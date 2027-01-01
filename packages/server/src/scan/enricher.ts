import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import {
  IMAGE_KINDS,
  normalizeRating,
  ratingAge,
  sortTitle,
  type AppConfig,
  type ImageKind,
  type ItemFacts,
} from '@sonovavi/core';
import type { ItemPatch, ItemRow, Store } from '@sonovavi/db';
import type {
  FoundCredit,
  FoundEpisode,
  FoundImage,
  LookupInput,
  LookupResult,
  MergedDetails,
} from '@sonovavi/metadata';
import type { ImageService } from '../context.js';
import { pool } from './probe.js';
import type { MetadataSource } from './source.js';
import { EVERYTHING } from './sync.js';

export interface EnrichDeps {
  store: Store;
  config: Pick<AppConfig, 'METADATA_LANGUAGE' | 'METADATA_COUNTRY'>;
  log: FastifyBaseLogger;
  images: ImageService;
  metadata: MetadataSource;
}

const PARALLEL = 2;
const RETRY_AFTER_MS = 86_400_000;
const MAX_CREDITS = 40;
const MAX_BACKDROPS = 3;
/** Kennungen der Titel, bei denen ein Dienst nicht geantwortet hat. */
const PROBLEMS = 'enrich.problems';
/** Titel, die auf Wunsch neu geholt werden; übersteht einen Neustart. */
const REFRESH = 'enrich.refresh';

/** Gesperrte Felder heißen wie in der API oder wie die Spalte. */
export function lockedFields(item: ItemRow): Set<string> {
  const names = JSON.parse(item.locked) as string[];
  const locked = new Set<string>();
  for (const name of names) {
    locked.add(name);
    locked.add(name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`));
  }
  if (locked.has('title')) locked.add('sort_title');
  if (locked.has('rating_label')) locked.add('rating_age');
  return locked;
}

const FACTS = [
  'filmingLocations',
  'basedOn',
  'budget',
  'boxOffice',
  'awardList',
  'nominations',
] as const;

/** Neues ersetzt Altes; was ein ausgefallener Dienst nicht liefert, bleibt. */
function mergedFacts(
  stored: string | null,
  details: MergedDetails,
): string | undefined {
  const found = FACTS.filter((key) => details[key] !== undefined);
  if (found.length === 0) return undefined;
  const facts = JSON.parse(stored ?? '{}') as ItemFacts;
  Object.assign(
    facts,
    Object.fromEntries(found.map((key) => [key, details[key]])),
  );
  return JSON.stringify(facts);
}

function unlocked(patch: ItemPatch, locked: ReadonlySet<string>): ItemPatch {
  return Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) => value !== undefined && !locked.has(key),
    ),
  );
}

export function createEnricher(deps: EnrichDeps) {
  const { store, config, log, images, metadata } = deps;

  const fileOf = (itemId: string) => store.files.ofItem(itemId)[0];

  /** Sprache der Angaben: die der Bibliothek, sonst die des Servers. */
  const languageOf = (item: ItemRow): string =>
    (item.library_id
      ? store.libraries.get(item.library_id)?.metadataLanguage
      : undefined) ?? config.METADATA_LANGUAGE;

  function inputFor(item: ItemRow, ids?: Record<string, string>): LookupInput {
    let file: string | undefined;
    let folder: string | undefined;
    if (item.type === 'series') {
      const episode = store.items.list(
        { types: ['episode'], seriesId: item.id, limit: 1 },
        EVERYTHING,
      )[0];
      const found = episode && fileOf(episode.id);
      const library = item.library_id
        ? store.libraries.get(item.library_id)
        : undefined;
      const root = library?.paths.find((entry) =>
        found?.path.startsWith(entry + path.sep),
      );
      const first =
        found && root && path.relative(root, found.path).split(path.sep)[0];
      // Der Serienordner ist die erste Ebene unter der Bibliothek.
      if (root && first && first !== path.basename(found.path)) {
        folder = path.join(root, first);
      }
    } else {
      file = fileOf(item.id)?.path;
      folder = file && path.dirname(file);
    }
    return {
      language: languageOf(item),
      kind: item.type === 'series' ? 'series' : 'movie',
      title: item.title,
      ids: ids ?? store.items.providerIds(item.id),
      ...(item.year && { year: item.year }),
      ...(folder && { folder }),
      ...(file && { file }),
    };
  }

  /** Bester Treffer zuerst: eigene Sprache, sprachlos, dann die übrigen. */
  function ranked(
    found: readonly FoundImage[],
    kind: ImageKind,
    wantedLanguage: string,
  ) {
    const language = (image: FoundImage) =>
      image.language?.startsWith(wantedLanguage) ? 0 : image.language ? 2 : 1;
    return found
      .filter((image) => image.kind === kind)
      .sort(
        (a, b) =>
          // Hintergründe mit Schrift sehen hinter dem Titel doppelt aus.
          (kind === 'backdrop'
            ? Number(Boolean(a.language)) - Number(Boolean(b.language))
            : language(a) - language(b)) || (b.score ?? 0) - (a.score ?? 0),
      );
  }

  async function importImages(
    item: ItemRow,
    found: readonly FoundImage[],
    replace: boolean,
    sources: Record<string, string> = {},
  ): Promise<void> {
    const locked = lockedFields(item);
    if (locked.has('images')) return;
    for (const kind of IMAGE_KINDS) {
      if (locked.has(kind)) continue;
      const wanted = ranked(found, kind, languageOf(item)).slice(
        0,
        kind === 'backdrop' ? MAX_BACKDROPS : 1,
      );
      for (const [position, image] of wanted.entries()) {
        const current = store.items.image(item.id, kind, position);
        if (current && current.source !== 'film' && !replace) continue;
        const provider = path.isAbsolute(image.url)
          ? 'local'
          : (sources[`images.${kind}`] ?? sources.images ?? 'online');
        await images.import(
          item.id,
          kind,
          { url: image.url, provider },
          position,
        );
      }
    }
  }

  async function finishImages(itemId: string): Promise<void> {
    await images.generateMissing(itemId);
    await images.updateColors(itemId);
  }

  function applyFields(item: ItemRow, details: MergedDetails): void {
    const locked = lockedFields(item);
    const label = normalizeRating(details.ratingLabel, config.METADATA_COUNTRY);
    const age = ratingAge(label);
    const patch: ItemPatch = {
      title: details.title,
      sort_title: details.title ? sortTitle(details.title) : undefined,
      original_title: details.originalTitle,
      tagline: details.tagline,
      overview: details.overview,
      year: details.year,
      premiere_date: details.premiereDate,
      end_date: details.endDate,
      status: details.status,
      // Die gemessene Laufzeit der Datei ist genauer.
      runtime_ms: item.runtime_ms ? undefined : details.runtimeMs,
      rating_label: label,
      rating_age: age,
      score: details.score,
      critic_score: details.criticScore,
      language: details.language,
      country: details.country,
      awards: details.awards,
      facts: mergedFacts(item.facts, details),
      homepage: details.homepage,
      trailer_url: details.trailerUrl,
    };
    const sources = JSON.parse(item.sources) as Record<string, string>;
    for (const [field, source] of Object.entries(details.sources)) {
      if (!locked.has(field)) sources[field] = source;
    }
    store.items.patch(item.id, {
      ...unlocked(patch, locked),
      sources: JSON.stringify(sources),
    });
    if (details.ids) store.items.setProviderIds(item.id, details.ids);
    if (details.ratings?.length) {
      store.items.setRatings(item.id, details.ratings);
    }
    for (const [kind, field, names] of [
      ['genre', 'genres', details.genres],
      ['studio', 'studios', details.studios],
      ['network', 'networks', details.networks],
      ['keyword', 'keywords', details.keywords],
    ] as const) {
      if (names?.length && !locked.has(field)) {
        store.items.setTags(item.id, kind, names);
      }
    }
    setCredits(item, details.credits);
  }

  function setCredits(item: ItemRow, credits?: readonly FoundCredit[]): void {
    const locked = lockedFields(item);
    if (!credits?.length || locked.has('credits') || locked.has('cast')) return;
    store.items.setCredits(item.id, credits.slice(0, MAX_CREDITS));
  }

  async function applyCollection(
    item: ItemRow,
    collection: MergedDetails['collection'],
  ): Promise<void> {
    if (item.type !== 'movie' || lockedFields(item).has('collections')) return;
    const all = store.items.list(
      { types: ['collection'], includeEmpty: true },
      EVERYTHING,
    );
    const key =
      collection &&
      (collection.id ? `tmdb-collection-${collection.id}` : collection.name);
    // Nach einer Korrektur gehört der Film nicht mehr in die alte Reihe.
    for (const id of store.items.collectionsOf(item.id)) {
      const other = all.find((entry) => entry.id === id);
      if (other?.scan_key && other.scan_key !== key) {
        store.items.removeFromCollection(id, [item.id]);
      }
    }
    if (!collection || !key) return;
    const target =
      all.find((entry) => entry.scan_key === key) ??
      store.items.create({
        type: 'collection',
        scan_key: key,
        title: collection.name,
        match_state: 'matched',
      });
    store.items.addToCollection(target.id, [item.id]);
    for (const [kind, url] of [
      ['poster', collection.posterUrl],
      ['backdrop', collection.backdropUrl],
    ] as const) {
      if (url && !store.items.image(target.id, kind)) {
        await images.import(target.id, kind, { url, provider: 'tmdb' });
      }
    }
    await images.updateColors(target.id);
  }

  /** Nur Bilder mit dem Namen der Datei; „folder.jpg“ gälte für alle. */
  async function ownImages(file: string): Promise<FoundImage[]> {
    const stem = path.basename(file, path.extname(file));
    const found = await metadata.findLocalImages(path.dirname(file), stem);
    return found
      .filter(
        (image) =>
          (image.score ?? 0) > 1 ||
          path.basename(image.url, path.extname(image.url)) === stem,
      )
      .map((image) => ({
        ...image,
        kind: image.kind === 'poster' ? 'thumb' : image.kind,
      }));
  }

  async function applyEpisode(
    episode: ItemRow,
    found: FoundEpisode | undefined,
    replace: boolean,
  ): Promise<void> {
    const file = fileOf(episode.id);
    const entries = file ? await metadata.readEpisodeNfo(file.path) : [];
    const local =
      entries.find((entry) => entry.episode === episode.number) ?? entries[0];
    // Die NFO-Datei neben der Folge gilt mehr als jeder Dienst.
    const info: Partial<FoundEpisode> = { ...found, ...local };
    store.items.patch(episode.id, {
      ...unlocked(
        {
          title: info.title,
          sort_title: info.title ? sortTitle(info.title) : undefined,
          overview: info.overview,
          premiere_date: info.airDate,
          year: info.airDate ? Number(info.airDate.slice(0, 4)) : undefined,
          runtime_ms: episode.runtime_ms ? undefined : info.runtimeMs,
          score: info.score,
        },
        lockedFields(episode),
      ),
      refreshed_at: Date.now(),
    });
    if (info.ids) store.items.setProviderIds(episode.id, info.ids);
    setCredits(episode, info.credits);
    const still = file ? await ownImages(file.path) : [];
    if (!still.length && info.stillUrl) {
      still.push({ kind: 'thumb', url: info.stillUrl });
    }
    await importImages(episode, still, replace);
    await finishImages(episode.id);
  }

  async function applyEpisodes(
    series: ItemRow,
    details: MergedDetails | undefined,
    episodes: readonly ItemRow[],
    replace: boolean,
  ): Promise<void> {
    for (const season of store.items.children(series.id, 'season')) {
      const info = details?.seasons?.find(
        (entry) => entry.season === season.number,
      );
      if (!info) continue;
      store.items.patch(
        season.id,
        unlocked(
          {
            title: info.title,
            overview: info.overview,
            premiere_date: info.airDate,
          },
          lockedFields(season),
        ),
      );
      if (info.posterUrl) {
        await importImages(
          season,
          [{ kind: 'poster', url: info.posterUrl }],
          replace,
        );
        await images.updateColors(season.id);
      }
    }
    for (const episode of episodes) {
      const found =
        details?.episodes?.find(
          (entry) =>
            entry.season === episode.season_number &&
            entry.episode === episode.number,
        ) ??
        // Tägliche Sendungen sind nur über das Datum zu finden.
        details?.episodes?.find(
          (entry) =>
            episode.premiere_date !== null &&
            entry.airDate === episode.premiere_date,
        );
      await applyEpisode(episode, found, replace);
    }
  }

  const episodesOf = (seriesId: string): ItemRow[] =>
    store.items.list(
      { types: ['episode'], seriesId, sort: [{ key: 'number' }] },
      EVERYTHING,
    );

  function problems(): Set<string> {
    return new Set(store.settings.get<string[]>(PROBLEMS, []));
  }
  function noteProblem(itemId: string, failed: boolean): void {
    const list = problems();
    if (failed) list.add(itemId);
    else list.delete(itemId);
    store.settings.set(PROBLEMS, [...list]);
  }

  async function apply(
    item: ItemRow,
    result: LookupResult,
    options: { replace: boolean; manual?: boolean },
  ): Promise<void> {
    const matched = options.manual || result.state === 'matched';
    noteProblem(item.id, result.problems.length > 0);
    for (const problem of result.problems) {
      log.warn(
        { provider: problem.provider, title: item.title },
        problem.message,
      );
    }
    // Auch ohne sicheren Treffer zählen Angaben aus lokalen Dateien.
    applyFields(item, result.details);
    store.items.patch(item.id, {
      match_state: options.manual
        ? 'manual'
        : item.match_state === 'manual'
          ? 'manual'
          : matched
            ? 'matched'
            : 'unmatched',
      match_score: result.confidence,
      refreshed_at: Date.now(),
    });
    const current = store.items.get(item.id) ?? item;
    await importImages(
      current,
      result.details.images ?? [],
      options.replace,
      result.details.sources,
    );
    if (matched) await applyCollection(current, result.details.collection);
    if (item.type === 'series') {
      await applyEpisodes(
        current,
        result.details,
        episodesOf(item.id),
        options.replace,
      );
    }
    await finishImages(item.id);
  }

  async function enrichVideo(item: ItemRow): Promise<void> {
    const file = fileOf(item.id)?.path;
    if (file) {
      const { details } = await metadata.lookupLocal(inputFor(item));
      applyFields(item, { ...details, ids: {}, credits: [] });
      const own = await ownImages(file);
      await importImages(item, own, false);
    }
    store.items.patch(item.id, {
      match_state: 'none',
      refreshed_at: Date.now(),
    });
    await finishImages(item.id);
  }

  async function refresh(
    item: ItemRow,
    replace = false,
    signal?: AbortSignal,
  ): Promise<void> {
    if (item.type === 'video') return enrichVideo(item);
    const result = await metadata.lookup(inputFor(item), signal);
    await apply(item, result, { replace });
  }

  async function enrichOne(item: ItemRow, signal: AbortSignal) {
    try {
      await refresh(item, false, signal);
    } catch (error) {
      signal.throwIfAborted();
      log.warn({ err: error, title: item.title }, 'Keine Angaben erhalten');
      // Sonst bliebe der Titel in der Warteschlange und käme sofort wieder.
      store.items.patch(item.id, {
        match_state: 'unmatched',
        refreshed_at: Date.now(),
      });
      noteProblem(item.id, true);
    }
  }

  /** Nicht Erkanntes und Gestörtes höchstens einmal am Tag erneut versuchen. */
  function requeueFailed(): void {
    const before = Date.now() - RETRY_AFTER_MS;
    const open = store.items.list(
      {
        types: ['movie', 'series'],
        matchState: 'unmatched',
        includeEmpty: true,
      },
      EVERYTHING,
    );
    const troubled = [...problems()].flatMap((id) => store.items.get(id) ?? []);
    for (const item of [...open, ...troubled]) {
      if (item.match_state === 'manual') continue;
      if ((item.refreshed_at ?? 0) < before) {
        store.items.patch(item.id, { match_state: 'pending' });
      }
    }
  }

  /** Folgen, die nach der Erkennung ihrer Serie dazugekommen sind. */
  async function enrichNewEpisodes(
    signal: AbortSignal,
    changed: Set<string>,
  ): Promise<void> {
    const fresh = new Map<string, ItemRow[]>();
    for (const episode of store.items.list(
      { types: ['episode'] },
      EVERYTHING,
    )) {
      if (episode.refreshed_at !== null || !episode.series_id) continue;
      const list = fresh.get(episode.series_id);
      if (list) list.push(episode);
      else fresh.set(episode.series_id, [episode]);
    }
    await pool([...fresh], PARALLEL, async ([seriesId, episodes]) => {
      signal.throwIfAborted();
      const series = store.items.get(seriesId);
      if (!series || series.match_state === 'pending') return;
      try {
        const known = series.match_state === 'unmatched';
        const result = known
          ? undefined
          : await metadata.lookup(inputFor(series), signal);
        await applyEpisodes(series, result?.details, episodes, false);
        changed.add(seriesId);
      } catch (error) {
        signal.throwIfAborted();
        log.warn({ err: error, title: series.title }, 'Folgen ohne Angaben');
      }
    });
  }

  async function refreshQueued(
    signal: AbortSignal,
    changed: Set<string>,
  ): Promise<void> {
    const queue = new Set(store.settings.get<string[]>(REFRESH, []));
    await pool([...queue], PARALLEL, async (id) => {
      signal.throwIfAborted();
      const item = store.items.get(id);
      if (item) {
        try {
          await refresh(item, false, signal);
          changed.add(id);
        } catch (error) {
          signal.throwIfAborted();
          log.warn(
            { err: error, title: item.title },
            'Keine neuen Angaben erhalten',
          );
        }
      }
      queue.delete(id);
      store.settings.set(REFRESH, [...queue]);
    });
  }

  return {
    inputFor,
    apply,
    refresh,

    /** Merkt alle Filme und Serien für den nächsten Lauf vor. */
    queueRefresh(libraryId?: string): void {
      const all = store.items.list(
        {
          types: ['movie', 'series'],
          includeEmpty: true,
          ...(libraryId && { libraryId }),
        },
        EVERYTHING,
      );
      store.settings.set(REFRESH, [
        ...new Set([
          ...store.settings.get<string[]>(REFRESH, []),
          ...all.map((item) => item.id),
        ]),
      ]);
    },

    /** Arbeitet alles Offene ab und liefert die geänderten Titel. */
    async run(signal: AbortSignal): Promise<Set<string>> {
      requeueFailed();
      const changed = new Set<string>();
      for (;;) {
        signal.throwIfAborted();
        const batch = store.items.pendingMatches(20);
        if (!batch.length) break;
        await pool(batch, PARALLEL, async (item) => {
          await enrichOne(item, signal);
          changed.add(item.id);
        });
      }
      await enrichNewEpisodes(signal, changed);
      await refreshQueued(signal, changed);
      return changed;
    },
  };
}
export type Enricher = ReturnType<typeof createEnricher>;
