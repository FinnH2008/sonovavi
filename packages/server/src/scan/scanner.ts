import { watch, type FSWatcher } from 'node:fs';
import { NotFoundError, ValidationError, type AppConfig } from '@sonovavi/core';
import type { ItemRow, Library } from '@sonovavi/db';
import type { LibraryService } from '../context.js';
import { mediaLock } from '../media/lock.js';
import { createAnalyzer, type AnalyzerDeps } from './analyzer.js';
import { scanPhotos } from '../photos/scan.js';
import { createEnricher, type EnrichDeps } from './enricher.js';
import { planFiles } from './plan.js';
import { probeLibrary } from './probe.js';
import { createSync, EVERYTHING } from './sync.js';
import { walk, type Walk } from './walk.js';

export type LibraryDeps = Omit<AnalyzerDeps, 'enabled'> &
  Omit<EnrichDeps, 'config'> & {
    config: AppConfig;
    notify?: ScanNotify;
  };

export interface ScanNotify {
  /**
   * Neue Titel eines Laufs, erst nach dem Holen der Angaben. `known` sind die
   * aus Bibliotheken, die vorher schon einmal eingelesen waren.
   */
  added(ids: string[], known: string[]): void;
  finished(result: {
    libraries: string[];
    ok: boolean;
    added: number;
    durationMs: number;
  }): void;
}

const ALL = '*';
const WATCH_DELAY_MS = 5000;

interface Job {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function job(): Job {
  let resolve: () => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

export function createLibrary(deps: LibraryDeps): LibraryService {
  const { store, config, log, events, metadata } = deps;
  const sync = createSync(store, log);
  const enricher = createEnricher(deps);
  const analyzer = createAnalyzer({
    ...deps,
    enabled: config.ANALYSIS_ENABLED,
  });
  const abort = new AbortController();
  const queue = new Map<string, Job>();
  const watchers = new Map<string, FSWatcher>();
  const delayed = new Map<string, NodeJS.Timeout>();
  let worker: Promise<void> | undefined;
  let watching = false;
  let state: { libraryName?: string; done: number; total: number } | undefined;

  function report(library: Library, done: number, total: number): void {
    state = { libraryName: library.name, done, total };
    events.emit({
      type: 'scan',
      running: true,
      libraryId: library.id,
      done,
      total,
    });
  }

  function announce(changed: Iterable<string>, removed: Iterable<string> = []) {
    const itemIds = [...new Set(changed)].filter((id) => store.items.get(id));
    const removedIds = [...new Set(removed)].filter(
      (id) => !store.items.get(id),
    );
    if (itemIds.length || removedIds.length) {
      events.emit({ type: 'library', itemIds, removedIds });
    }
  }

  interface Found {
    all: string[];
    known: string[];
  }

  async function scanLibrary(library: Library, found: Found): Promise<void> {
    const { signal } = abort;
    report(library, 0, 0);
    const progress = (done: number, total: number) =>
      report(library, done, total);
    if (library.kind === 'photos') {
      await scanPhotos(deps, library, signal, progress);
      store.libraries.markScanned(library.id);
      events.emit({ type: 'library', itemIds: [], removedIds: [] });
      return;
    }
    // Während Dateien verwaltet werden, darf der Ordner nicht gelesen werden.
    const { planned, result } = await mediaLock(store, async () => {
      const walks: Walk[] = [];
      for (const root of library.paths) walks.push(await walk(root, signal));
      const planned = planFiles(
        library.kind,
        walks.flatMap((entry) => entry.files),
      );
      const result = await sync(library, walks, planned, signal, progress);
      store.items.pruneEmpty();
      return { planned, result };
    });
    announce(result.changed, result.removed);
    for (const id of result.added) {
      found.all.push(id);
      // Beim allerersten Einlesen wäre alles „neu“.
      if (library.scannedAt !== null) found.known.push(id);
    }
    const probed = await probeLibrary(deps, library, planned, signal, progress);
    // Extras und neue Folgen bekommen ihre Szenenbilder gleich.
    for (const id of probed) {
      const type = store.items.get(id)?.type;
      if (type === 'extra') await deps.images.generateMissing(id);
    }
    announce(probed);
    analyzer.wake();
    store.libraries.markScanned(library.id);
  }

  async function runScan(target: string): Promise<void> {
    const libraries = store.libraries
      .list()
      .filter((library) => target === ALL || library.id === target);
    const found: Found = { all: [], known: [] };
    const started = Date.now();
    let ok = false;
    try {
      for (const library of libraries) await scanLibrary(library, found);
      announce(await enricher.run(abort.signal));
      ok = true;
    } finally {
      tell(libraries, found, ok, Date.now() - started);
    }
    analyzer.wake();
    if (watching) watchLibraries();
  }

  /** Auch nach einem Abbruch: Was angelegt wurde, kommt nicht noch einmal. */
  function tell(
    libraries: Library[],
    found: Found,
    ok: boolean,
    durationMs: number,
  ): void {
    try {
      if (found.all.length) deps.notify?.added(found.all, found.known);
      if (abort.signal.aborted) return;
      deps.notify?.finished({
        libraries: libraries.map((library) => library.name),
        ok,
        added: found.all.length,
        durationMs,
      });
    } catch (error) {
      log.warn({ err: error }, 'Neue Titel nicht gemeldet');
    }
  }

  async function drain(): Promise<void> {
    for (const [target, pending] of queue) {
      queue.delete(target);
      try {
        await runScan(target);
        pending.resolve();
      } catch (error) {
        if (abort.signal.aborted) pending.resolve();
        else {
          log.error({ err: error }, 'Einlesen fehlgeschlagen');
          pending.reject(error);
        }
      }
    }
    state = undefined;
    worker = undefined;
    events.emit({ type: 'scan', running: false, done: 0, total: 0 });
  }

  function scan(libraryId?: string): Promise<void> {
    if (abort.signal.aborted) return Promise.resolve();
    // Ein wartender Gesamtlauf deckt jede einzelne Bibliothek mit ab.
    const target = queue.has(ALL) ? ALL : (libraryId ?? ALL);
    let pending = queue.get(target);
    if (!pending) {
      pending = job();
      queue.set(target, pending);
    }
    // Erst nach dem Eintragen starten, damit Doppelte zusammenfallen.
    worker ??= Promise.resolve().then(drain);
    return pending.promise;
  }

  const background = (work: Promise<void>) =>
    work.catch((error: unknown) =>
      log.error({ err: error }, 'Einlesen fehlgeschlagen'),
    );

  function watchLibraries(): void {
    const wanted = new Map(
      store.libraries
        .list()
        .flatMap((library) =>
          library.paths.map((folder) => [folder, library.id] as const),
        ),
    );
    for (const [folder, watcher] of watchers) {
      if (!wanted.has(folder)) {
        watcher.close();
        watchers.delete(folder);
      }
    }
    for (const [folder, libraryId] of wanted) {
      if (watchers.has(folder)) continue;
      const changed = () => {
        clearTimeout(delayed.get(libraryId));
        delayed.set(
          libraryId,
          setTimeout(() => background(scan(libraryId)), WATCH_DELAY_MS),
        );
      };
      try {
        const watcher = watch(folder, { recursive: true }, changed);
        watcher.on('error', (error) => {
          log.warn({ err: error, folder }, 'Ordnerüberwachung beendet');
          watcher.close();
          watchers.delete(folder);
        });
        watchers.set(folder, watcher);
      } catch (error) {
        // Netzlaufwerke können das oft nicht; dann bleibt der Zeitplan.
        log.warn({ err: error, folder }, 'Ordner lässt sich nicht überwachen');
      }
    }
  }

  function itemOf(itemId: string): ItemRow {
    const item = store.items.get(itemId);
    if (!item) throw new NotFoundError();
    return item;
  }

  /** Folgen und Staffeln hängen an den Angaben ihrer Serie. */
  function matchable(itemId: string): ItemRow {
    const item = itemOf(itemId);
    const target = item.series_id ? itemOf(item.series_id) : item;
    if (target.type !== 'movie' && target.type !== 'series') {
      throw new ValidationError('Dafür gibt es keine Suche bei Diensten.');
    }
    return target;
  }

  return {
    start() {
      watching = true;
      analyzer.start();
      watchLibraries();
      // Die regelmäßigen Läufe plant die Aufgabenverwaltung.
      background(scan());
    },

    async stop() {
      watching = false;
      abort.abort();
      for (const timer of delayed.values()) clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
      await worker;
      await analyzer.stop();
    },

    scan,

    refreshAll(libraryId) {
      if (!config.METADATA_ONLINE) {
        throw new ValidationError('Online-Dienste sind abgeschaltet.');
      }
      enricher.queueRefresh(libraryId);
      background(scan());
    },

    async refresh(itemId, options) {
      const item = itemOf(itemId);
      const target = item.type === 'video' ? item : matchable(item.id);
      await enricher.refresh(target, options?.replaceImages, abort.signal);
      announce([target.id]);
    },

    async searchMatches(itemId, query) {
      const item = matchable(itemId);
      const input = enricher.inputFor(item, {});
      const hits = await metadata.search({
        ...input,
        ...(query?.title && { title: query.title }),
        ...(query?.year && { year: query.year }),
      });
      return hits.map((hit) => ({
        provider: hit.provider,
        providerId: hit.id,
        title: hit.title,
        confidence: hit.confidence,
        ...(hit.originalTitle && { originalTitle: hit.originalTitle }),
        ...(hit.year && { year: hit.year }),
        ...(hit.overview && { overview: hit.overview }),
        ...(hit.posterUrl && { poster: hit.posterUrl }),
      }));
    },

    async applyMatch(itemId, match) {
      const item = matchable(itemId);
      const result = await metadata.fetchById(
        item.type === 'series' ? 'series' : 'movie',
        match.provider,
        match.providerId,
        enricher.inputFor(item, {}),
        abort.signal,
      );
      // Alte Kennungen und Bilder gehören zum falschen Titel.
      store.items.clearProviderIds(item.id);
      store.items.setProviderIds(item.id, {
        [match.provider]: match.providerId,
      });
      store.items.clearRatingsAndFacts(item.id);
      if (!item.locked.includes('"images"')) {
        for (const image of store.items.images(item.id)) {
          if (!item.locked.includes(`"${image.kind}"`)) {
            store.items.removeImage(item.id, image.kind, image.position);
          }
        }
      }
      await enricher.apply(item, result, { replace: true, manual: true });
      store.items.pruneEmpty();
      announce([item.id]);
    },

    async searchArtwork(itemId) {
      const item = matchable(itemId);
      return metadata.images(enricher.inputFor(item));
    },

    async refreshPerson(personId) {
      const person = store.items.getPerson(personId);
      if (!person) throw new NotFoundError();
      const details = await metadata.person({
        name: person.name,
        ...(person.tmdb_id && { tmdbId: person.tmdb_id }),
      });
      store.items.patchPerson(personId, {
        refreshed_at: Date.now(),
        ...(details?.biography && { biography: details.biography }),
        ...(details?.birthday && { birthday: details.birthday }),
        ...(details?.deathday && { deathday: details.deathday }),
        ...(details?.birthplace && { birthplace: details.birthplace }),
        ...(details?.imageUrl && { image_url: details.imageUrl }),
      });
    },

    prioritizeAnalysis: (fileId) => analyzer.prioritize(fileId),
    wakeAnalysis: () => analyzer.wake(),

    reanalyze(itemId) {
      const item = itemOf(itemId);
      const ids =
        item.type === 'series' || item.type === 'season'
          ? store.items
              .list(
                {
                  types: ['episode'],
                  ...(item.type === 'series'
                    ? { seriesId: item.id }
                    : { parentId: item.id }),
                  sort: [{ key: 'number', desc: true }],
                },
                EVERYTHING,
              )
              .map((episode) => episode.id)
          : [item.id];
      for (const id of ids) {
        for (const file of store.files.ofItem(id)) {
          store.files.requeue(file.id);
          analyzer.prioritize(file.id);
        }
      }
    },

    providerKeys() {
      // Was in der Umgebung steht, lässt sich in der Oberfläche nicht ändern.
      const fromEnv = {
        tmdb: config.TMDB_API_KEY,
        omdb: config.OMDB_API_KEY,
        mdblist: config.MDBLIST_API_KEY,
        fanart: config.FANART_API_KEY,
        opensubtitles: config.OPENSUBTITLES_API_KEY,
      };
      return {
        ...store.settings.get<Record<string, string>>('providerKeys', {}),
        ...Object.fromEntries(
          Object.entries(fromEnv).filter(([, value]) => value !== ''),
        ),
      };
    },

    status() {
      const count = (matchState: string) =>
        store.items.count(
          {
            types: ['movie', 'series', 'video'],
            matchState,
            includeEmpty: true,
          },
          EVERYTHING,
        );
      return {
        scan: {
          running: state !== undefined,
          done: state?.done ?? 0,
          total: state?.total ?? 0,
          ...(state?.libraryName && { libraryName: state.libraryName }),
        },
        metadata: {
          pending: count('pending'),
          unmatched: count('unmatched'),
        },
        analysis: analyzer.status(),
      };
    },
  };
}
