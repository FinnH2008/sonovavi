/** Umbenennen, Papierkorb, Wiederherstellen und endgültiges Löschen. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ConflictError,
  ForbiddenError,
  newId,
  NotFoundError,
  type RenamePlan,
} from '@sonovavi/core';
import type { Library, MediaFile, TrashRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { planFiles } from '../scan/plan.js';
import { walk } from '../scan/walk.js';
import { moveAll, type Move } from './move.js';
import { targetOf } from './naming.js';
import {
  exists,
  fileError,
  inside,
  isWritable,
  locate,
  ReadOnlyError,
  removeEmpty,
  TRASH_FOLDER,
  within,
} from './paths.js';
import { sidecarsOf } from './sidecars.js';

function find(ctx: AppContext, fileId: string) {
  const file = ctx.store.files.get(fileId);
  const item = file && ctx.store.items.get(file.itemId);
  const library = item?.library_id && ctx.store.libraries.get(item.library_id);
  if (!file || !item || !library) {
    throw new NotFoundError('Diese Datei gibt es nicht.');
  }
  return { file, item, library };
}

/** Eine vermisste Zeile unter diesem Pfad ist überholt. */
function clearStale(ctx: AppContext, target: string, own: string): void {
  const other = ctx.store.files.getByPath(target);
  if (!other || other.id === own) return;
  if (other.missingSince === null || other.trashedAt) {
    throw new ConflictError('Dort liegt schon eine andere Datei.');
  }
  ctx.store.files.remove(other.id);
}

/** Untertitel neben dem Video ziehen mit um. */
function relocateStreams(
  ctx: AppContext,
  file: MediaFile,
  moves: readonly Move[],
): void {
  const targets = new Map(moves.map((move) => [move.from, move.to]));
  if (!file.streams.some((s) => targets.has(s.externalPath ?? ''))) return;
  ctx.store.files.saveStreams(
    file.id,
    file.streams.map((stream) => {
      const to = targets.get(stream.externalPath ?? '');
      return to ? { ...stream, externalPath: to } : stream;
    }),
  );
}

export async function planRename(
  ctx: AppContext,
  fileId: string,
): Promise<RenamePlan> {
  let from = '';
  try {
    const { file, item, library } = find(ctx, fileId);
    from = file.path;
    const { root, segments } = await locate(library.paths, file.path);
    const target = targetOf({
      item,
      series: item.series_id ? ctx.store.items.get(item.series_id) : undefined,
      file,
      versions:
        ctx.store.files.ofItem(item.id).filter((f) => f.part === file.part)
          .length > 1,
      segments,
    });
    if ('problem' in target) {
      return { fileId, from, to: from, problem: target.problem };
    }
    const to = path.join(root, ...target.segments);
    const problem = !(await isWritable(path.dirname(from)))
      ? new ReadOnlyError().message
      : to === from
        ? 'Der Name passt bereits.'
        : (await exists(to))
          ? 'Am Ziel liegt schon eine Datei.'
          : undefined;
    return { fileId, from, to, ...(problem && { problem }) };
  } catch (error) {
    return { fileId, from, to: from, problem: message(ctx, error) };
  }
}

export async function previewRename(
  ctx: AppContext,
  fileIds: readonly string[],
): Promise<RenamePlan[]> {
  const plans: RenamePlan[] = [];
  const taken = new Set<string>();
  for (const id of new Set(fileIds)) {
    const plan = await planRename(ctx, id);
    if (!plan.problem && taken.has(plan.to)) {
      plan.problem = 'Zwei Dateien bekämen denselben Namen.';
    }
    taken.add(plan.to);
    plans.push(plan);
  }
  return plans;
}

export function message(ctx: AppContext, error: unknown): string {
  const known = fileError(error);
  if (known instanceof Error && 'status' in known) return known.message;
  ctx.log.error({ err: error }, 'Dateivorgang fehlgeschlagen');
  return 'Das hat nicht geklappt.';
}

/** Führt nur aus, was der Server selbst so planen würde. */
export async function rename(
  ctx: AppContext,
  wanted: RenamePlan,
): Promise<void> {
  const plan = await planRename(ctx, wanted.fileId);
  if (plan.problem) throw new ConflictError(plan.problem);
  if (plan.from !== wanted.from || plan.to !== wanted.to) {
    throw new ConflictError(
      'Der Vorschlag ist veraltet. Bitte noch einmal ansehen.',
    );
  }
  const { file, library } = find(ctx, plan.fileId);
  const { root } = within(library.paths, plan.from);
  const folder = path.dirname(plan.to);
  const stem = path.basename(plan.to, path.extname(plan.to));
  const moves: Move[] = [
    { from: plan.from, to: plan.to },
    ...(await sidecarsOf(plan.from)).map((sidecar) => ({
      from: sidecar.path,
      to: path.join(folder, sidecar.folder, stem + sidecar.rest),
    })),
  ];
  clearStale(ctx, plan.to, file.id);
  const moved = await moveAll(root, moves);
  try {
    ctx.store.transaction(() => {
      ctx.store.files.relocate(file.id, file.itemId, plan.to);
      relocateStreams(ctx, file, moves);
    });
  } catch (error) {
    await moved.undo();
    throw error;
  }
  await removeLeftovers(root, moves);
}

/** Leer gewordene Ordner verschwinden, die Wurzel nie. */
async function removeLeftovers(
  root: string,
  moves: readonly Move[],
): Promise<void> {
  const folders = new Set<string>();
  for (const { from } of moves) {
    let folder = path.dirname(from);
    while (inside(root, folder)) {
      folders.add(folder);
      folder = path.dirname(folder);
    }
  }
  await removeEmpty([...folders].sort((a, b) => a.length - b.length));
}

/**
 * Nach dem Umbenennen gelten neue Wiedererkennungsschlüssel, damit neue
 * Fassungen und Folgen beim selben Titel landen.
 */
export async function rekey(
  ctx: AppContext,
  library: Library,
  fileIds: readonly string[],
): Promise<void> {
  const { items, files } = ctx.store;
  const found = [];
  const signal = new AbortController().signal;
  for (const root of library.paths) {
    found.push(...(await walk(root, signal)).files);
  }
  const planned = new Map(
    planFiles(library.kind, found).map((p) => [p.file.path, p.target]),
  );
  const free = (
    type: 'movie' | 'video' | 'episode' | 'season' | 'series',
    key: string,
  ) => !items.findByScanKey(library.id, type, key);
  ctx.store.transaction(() => {
    for (const id of fileIds) {
      const file = files.get(id);
      const item = file && items.get(file.itemId);
      const target = file && planned.get(file.path);
      if (!item || !target || item.type !== target.type) continue;
      if (target.type === 'episode') {
        const series = item.series_id && items.get(item.series_id);
        const key = target.series.key;
        if (series && series.scan_key !== key && free('series', key)) {
          items.patch(series.id, { scan_key: key });
          for (const season of items.children(series.id, 'season')) {
            if (free('season', `${key}#${season.number}`)) {
              items.patch(season.id, { scan_key: `${key}#${season.number}` });
            }
            for (const episode of items.children(season.id, 'episode')) {
              const next = `${key}#${episode.season_number}x${episode.number}`;
              if (free('episode', next)) {
                items.patch(episode.id, { scan_key: next });
              }
            }
          }
        }
      }
      if (
        (target.type === 'movie' ||
          target.type === 'video' ||
          target.type === 'episode') &&
        free(target.type, target.key)
      ) {
        items.patch(item.id, { scan_key: target.key });
      }
    }
  });
}

// Papierkorb ------------------------------------------------------------------

export async function trash(ctx: AppContext, fileId: string): Promise<void> {
  const { file, library } = find(ctx, fileId);
  const { root } = await locate(library.paths, file.path);
  const id = newId();
  const bin = path.join(root, TRASH_FOLDER, id);
  const moves: Move[] = [
    file.path,
    ...(await sidecarsOf(file.path)).map((sidecar) => sidecar.path),
  ].map((from) => ({ from, to: path.join(bin, path.relative(root, from)) }));
  const stored = moves[0]?.to ?? '';
  const moved = await moveAll(root, moves);
  try {
    ctx.store.transaction(() => {
      ctx.store.media.trash({
        id,
        file_id: file.id,
        root,
        original_path: file.path,
        moves: JSON.stringify(moves),
        size: file.size,
        deleted_at: Date.now(),
      });
      relocateStreams(ctx, file, moves);
      ctx.store.media.setTrashed(file.id, stored);
    });
  } catch (error) {
    await moved.undo();
    throw error;
  }
  await removeLeftovers(root, moves);
}

/** Prüft, dass ein Eintrag nur auf Dateien in seinem Papierkorb zeigt. */
async function checked(ctx: AppContext, entry: TrashRow) {
  const roots = ctx.store.libraries.list().flatMap((library) => library.paths);
  if (!roots.includes(entry.root)) {
    throw new ForbiddenError(
      'Der Ordner gehört zu keiner Bibliothek mehr. Nichts wurde geändert.',
    );
  }
  const bin = path.join(entry.root, TRASH_FOLDER, entry.id);
  const moves = JSON.parse(entry.moves) as Move[];
  const refused = () =>
    new ForbiddenError('Dieser Eintrag zeigt aus dem Papierkorb hinaus.');
  const real = await fs.realpath(entry.root).catch((error: unknown) => {
    throw fileError(error);
  });
  for (const move of moves) {
    if (!inside(bin, move.to)) throw refused();
    within([entry.root], move.from);
    // Ein untergeschobener Verweis im Papierkorb ändert den echten Ort.
    const folder = await fs
      .realpath(path.dirname(move.to))
      .catch(() => undefined);
    const expected = path.join(
      real,
      path.relative(entry.root, path.dirname(move.to)),
    );
    if (folder !== undefined && folder !== expected) throw refused();
  }
  return { bin, moves };
}

const entryOf = (ctx: AppContext, id: string) => {
  const entry = ctx.store.media.trashEntry(id);
  if (!entry) throw new NotFoundError('Diesen Eintrag gibt es nicht.');
  return entry;
};

export async function restore(ctx: AppContext, id: string): Promise<void> {
  const entry = entryOf(ctx, id);
  const { moves } = await checked(ctx, entry);
  // Fehlende Begleiter halten das Video nicht auf.
  const back: Move[] = [];
  for (const [index, move] of moves.entries()) {
    if (index === 0 || (await exists(move.to))) {
      back.push({ from: move.to, to: move.from });
    }
  }
  const fileId = entry.file_id;
  if (fileId) clearStale(ctx, entry.original_path, fileId);
  const moved = await moveAll(entry.root, back);
  try {
    ctx.store.transaction(() => {
      // Die Datei ist bis hierher ausgeblendet, darum erst einblenden.
      if (fileId) {
        ctx.store.media.setRestored(fileId, entry.original_path);
        const file = ctx.store.files.get(fileId);
        if (file) relocateStreams(ctx, file, back);
      }
      ctx.store.media.removeTrash(id);
    });
  } catch (error) {
    await moved.undo();
    throw error;
  }
  await removeLeftovers(entry.root, back);
}

/** Der einzige Weg, auf dem eine Datei wirklich verschwindet. */
export async function purge(ctx: AppContext, id: string): Promise<void> {
  const entry = entryOf(ctx, id);
  const { moves } = await checked(ctx, entry);
  for (const move of moves) {
    await fs.unlink(move.to).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw fileError(error);
    });
  }
  await removeLeftovers(
    entry.root,
    moves.map((move) => ({ from: move.to, to: '' })),
  );
  ctx.store.transaction(() => {
    ctx.store.media.removeTrash(id);
    if (entry.file_id) ctx.store.files.remove(entry.file_id);
    ctx.store.items.pruneEmpty();
  });
}
