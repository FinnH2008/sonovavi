import { setImmediate as yieldLoop } from 'node:timers/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { sortTitle } from '@sonovavi/core';
import type { ItemRow, Library, MediaFile, Store, Viewer } from '@sonovavi/db';
import type { PlannedFile, PlannedTitle } from './plan.js';
import type { Walk } from './walk.js';

export const EVERYTHING: Viewer = {
  userId: '',
  maxAge: null,
  libraryIds: null,
};

const KEEP_MISSING_MS = 7 * 86_400_000;
const CHUNK = 40;

type Episode = Extract<PlannedTitle, { type: 'episode' }>;

export interface SyncResult {
  changed: Set<string>;
  removed: Set<string>;
  /** Neu angelegte Filme, Videos und Folgen. */
  added: Set<string>;
}

const QUALITY_RANK: Record<string, number> = {
  '2160p': 6,
  '1440p': 5,
  '1080p': 4,
  '1080i': 3,
  '720p': 2,
  '576p': 1,
};

/** Beste Kopie zuerst, Extras erst, wenn ihr Film schon steht. */
function order(a: PlannedFile, b: PlannedFile): number {
  return (
    Number(a.target.type === 'extra') - Number(b.target.type === 'extra') ||
    a.target.key.localeCompare(b.target.key) ||
    (QUALITY_RANK[b.quality ?? ''] ?? 0) -
      (QUALITY_RANK[a.quality ?? ''] ?? 0) ||
    b.file.size - a.file.size ||
    (a.part ?? 0) - (b.part ?? 0)
  );
}

const within = (folder: string, file: string) =>
  file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

export function createSync(store: Store, log: FastifyBaseLogger) {
  const hasPresentEpisodes = (seriesId: string) =>
    store.items.count({ types: ['episode'], seriesId, limit: 1 }, EVERYTHING) >
    0;

  /** Umbenannte Einträge behalten Metadaten und Sehstand. */
  function rekey(
    item: ItemRow,
    key: string,
    title: string,
    extra: Parameters<Store['items']['patch']>[1] = {},
  ) {
    const fromName = ['pending', 'none', 'unmatched'].includes(
      item.match_state,
    );
    store.items.patch(item.id, {
      ...extra,
      scan_key: key,
      ...(fromName &&
        !item.locked.includes('"title"') && {
          title,
          sort_title: sortTitle(title),
        }),
    });
    return item.id;
  }

  function seriesFor(
    library: Library,
    target: Episode,
    moved?: ItemRow,
  ): string {
    const { series } = target;
    const known = store.items.findByScanKey(library.id, 'series', series.key);
    if (known) return known.id;
    const old = moved?.series_id ? store.items.get(moved.series_id) : undefined;
    if (old?.library_id === library.id && !hasPresentEpisodes(old.id)) {
      return rekey(old, series.key, series.title);
    }
    const created = store.items.create({
      type: 'series',
      library_id: library.id,
      scan_key: series.key,
      title: series.title,
      year: series.year ?? null,
    });
    store.items.setProviderIds(created.id, target.ids);
    return created.id;
  }

  function episodeParents(
    library: Library,
    target: Episode,
    moved?: ItemRow,
  ): { series_id: string; parent_id: string } {
    const seriesId = seriesFor(library, target, moved);
    const key = `${target.series.key}#${target.season}`;
    const title = target.season === 0 ? 'Specials' : `Staffel ${target.season}`;
    const known = store.items.findByScanKey(library.id, 'season', key);
    if (known) return { series_id: seriesId, parent_id: known.id };
    const old = moved?.parent_id ? store.items.get(moved.parent_id) : undefined;
    if (old?.series_id === seriesId && old.number === target.season) {
      return { series_id: seriesId, parent_id: rekey(old, key, old.title) };
    }
    const season = store.items.create({
      type: 'season',
      library_id: library.id,
      scan_key: key,
      title,
      series_id: seriesId,
      parent_id: seriesId,
      number: target.season,
      season_number: target.season,
      match_state: 'none',
    });
    return { series_id: seriesId, parent_id: season.id };
  }

  /** Liefert die Kennung des Titels, zu dem die Datei gehört. */
  function ensureItem(
    library: Library,
    target: PlannedTitle,
    moved?: ItemRow,
  ): string | undefined {
    const known = store.items.findByScanKey(
      library.id,
      target.type,
      target.key,
    );
    if (known) return known.id;
    const reusable =
      moved?.type === target.type &&
      moved.library_id === library.id &&
      store.files.ofItem(moved.id).length === 0
        ? moved
        : undefined;
    const base = {
      type: target.type,
      library_id: library.id,
      scan_key: target.key,
      title: target.title,
      year: target.year ?? null,
    };

    if (target.type === 'episode') {
      const place = {
        ...episodeParents(library, target, moved),
        number: target.episode,
        number_end: target.episodeEnd ?? null,
        season_number: target.season,
      };
      if (reusable) {
        return rekey(reusable, target.key, target.title, place);
      }
      return store.items.create({
        ...base,
        ...place,
        premiere_date: target.airDate ?? null,
        match_state: 'none',
      }).id;
    }
    if (target.type === 'extra') {
      const owner = store.items.findByScanKey(
        library.id,
        target.owner.type,
        target.owner.key,
      );
      if (!owner) return undefined;
      if (reusable) {
        return rekey(reusable, target.key, target.title, {
          parent_id: owner.id,
        });
      }
      return store.items.create({
        ...base,
        parent_id: owner.id,
        extra_kind: target.extraKind,
        match_state: 'none',
      }).id;
    }
    if (reusable) return rekey(reusable, target.key, target.title);
    const created = store.items.create({
      ...base,
      premiere_date: target.premiereDate ?? null,
    });
    store.items.setProviderIds(created.id, target.ids);
    return created.id;
  }

  /** Der Titel, den die Oberfläche neu laden muss. */
  function touch(result: SyncResult, itemId: string) {
    const item = store.items.get(itemId);
    if (!item) return;
    result.changed.add(item.series_id ?? item.parent_id ?? item.id);
  }

  function addFile(
    library: Library,
    planned: PlannedFile,
    result: SyncResult,
  ): void {
    const { file } = planned;
    const known = store.files.getByPath(file.path);
    if (known) {
      if (known.size !== file.size || known.mtimeMs !== file.mtimeMs) {
        store.files.invalidate(known.id, file.size, file.mtimeMs);
        touch(result, known.itemId);
      } else if (known.missingSince !== null) {
        store.files.markMissing(known.id, false);
        touch(result, known.itemId);
      }
      return;
    }
    const moved: MediaFile | undefined = store.files.findMoved(
      file.size,
      file.mtimeMs,
    );
    const previous = moved && store.items.get(moved.itemId);
    // Was von Hand zugeordnet wurde, bleibt auch nach dem Verschieben dort.
    const pinned = moved?.pinned && previous?.library_id === library.id;
    // Was es noch nicht gab, ist neu; Umbenanntes und Verschobenes nicht.
    const fresh =
      !pinned &&
      !moved &&
      planned.target.type !== 'extra' &&
      !store.items.findByScanKey(
        library.id,
        planned.target.type,
        planned.target.key,
      );
    const itemId = pinned
      ? previous?.id
      : ensureItem(library, planned.target, previous);
    if (!itemId) return;
    if (moved) store.files.relocate(moved.id, itemId, file.path);
    else {
      store.files.create({
        itemId,
        path: file.path,
        size: file.size,
        mtimeMs: file.mtimeMs,
        ...(planned.part && { part: planned.part }),
        ...(planned.edition && { edition: planned.edition }),
        ...(planned.quality && { quality: planned.quality }),
      });
    }
    if (fresh) result.added.add(itemId);
    touch(result, itemId);
  }

  function markVanished(
    library: Library,
    walks: readonly Walk[],
    found: ReadonlySet<string>,
    result: SyncResult,
  ): void {
    const offline = walks.filter((walk) => !walk.available);
    for (const walk of offline) {
      log.warn(
        { folder: walk.root, library: library.name },
        'Ordner ist nicht lesbar oder leer; nichts wird als fehlend markiert.',
      );
    }
    const shielded = [
      ...offline.map((walk) => walk.root),
      ...walks.flatMap((walk) => walk.unreadable),
    ];
    for (const file of store.files.listOfLibrary(library.id)) {
      if (found.has(file.path)) continue;
      if (shielded.some((folder) => within(folder, file.path))) continue;
      const entry = store.files.get(file.id);
      if (!entry) continue;
      if (file.missing_since === null) {
        store.files.markMissing(file.id, true);
        touch(result, entry.itemId);
      } else if (Date.now() - file.missing_since > KEEP_MISSING_MS) {
        const item = store.items.get(entry.itemId);
        store.files.remove(file.id);
        for (const id of [item?.id, item?.parent_id, item?.series_id]) {
          if (id) result.removed.add(id);
        }
      }
    }
  }

  return async function sync(
    library: Library,
    walks: readonly Walk[],
    planned: readonly PlannedFile[],
    signal: AbortSignal,
    progress: (done: number, total: number) => void,
  ): Promise<SyncResult> {
    const result: SyncResult = {
      changed: new Set(),
      removed: new Set(),
      added: new Set(),
    };
    const found = new Set(planned.map((entry) => entry.file.path));
    // Zuerst Verschwundenes markieren, sonst wird Umbenanntes nicht erkannt.
    store.transaction(() => markVanished(library, walks, found, result));
    const sorted = [...planned].sort(order);
    for (let from = 0; from < sorted.length; from += CHUNK) {
      signal.throwIfAborted();
      store.transaction(() => {
        for (const entry of sorted.slice(from, from + CHUNK)) {
          addFile(library, entry, result);
        }
      });
      progress(Math.min(sorted.length, from + CHUNK), sorted.length);
      await yieldLoop();
    }
    return result;
  };
}
