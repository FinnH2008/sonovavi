import {
  AppError,
  translateGenre,
  UpstreamError,
  type ApiProvider,
  type ArtworkCandidate,
} from '@sonovavi/core';
import { mergeDetails, sortByPriority, type DetailsPart } from './merge.js';
import {
  anilist,
  ANILIST_THRESHOLD,
  pingAnilist,
} from './providers/anilist.js';
import { fanart, pingFanart } from './providers/fanart.js';
import { imdb, pingImdb } from './providers/imdb.js';
import { local } from './providers/local.js';
import { mdblist, pingMdblist } from './providers/mdblist.js';
import { omdb, pingOmdb } from './providers/omdb.js';
import { pingTmdb, tmdb } from './providers/tmdb.js';
import { pingTvmaze, tvmaze } from './providers/tvmaze.js';
import { pingWikidata, wikidata } from './providers/wikidata.js';
import { MATCH_THRESHOLD } from './score.js';
import type {
  LookupInput,
  LookupKind,
  LookupResult,
  MetadataProvider,
  PersonDetails,
  ProviderContext,
  SearchHit,
} from './types.js';
import { uniqueBy } from './util.js';

export interface MetadataOptions {
  keys: Record<string, string>;
  language: string;
  country: string;
  online: boolean;
  disabled?: string[];
  /** Ohne Ordner bleibt der IMDb-Datensatz außen vor. */
  dataDir?: string;
  fetch?: typeof globalThis.fetch;
}

/** Ob und woher ein Schlüssel hinterlegt ist, weiß nur der Aufrufer. */
export type ProviderInfo = Omit<ApiProvider, 'hasKey' | 'fromEnv'>;

export interface MetadataService {
  providers(): ProviderInfo[];
  lookup(input: LookupInput, signal?: AbortSignal): Promise<LookupResult>;
  search(input: LookupInput, signal?: AbortSignal): Promise<SearchHit[]>;
  fetchById(
    kind: LookupKind,
    provider: string,
    id: string,
    input: LookupInput,
    signal?: AbortSignal,
  ): Promise<LookupResult>;
  images(input: LookupInput, signal?: AbortSignal): Promise<ArtworkCandidate[]>;
  person(
    input: { name: string; tmdbId?: string },
    signal?: AbortSignal,
  ): Promise<PersonDetails | undefined>;
  testProvider(
    id: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; message: string }>;
}

const PROVIDERS = [
  local,
  tmdb,
  tvmaze,
  wikidata,
  mdblist,
  imdb,
  omdb,
  fanart,
  anilist,
];

const PINGS: Record<string, (ctx: ProviderContext) => Promise<boolean>> = {
  tmdb: pingTmdb,
  tvmaze: pingTvmaze,
  wikidata: pingWikidata,
  omdb: pingOmdb,
  mdblist: pingMdblist,
  imdb: pingImdb,
  fanart: pingFanart,
  anilist: pingAnilist,
};

/** Womit ein Dienst einen Titel ohne Suche findet. */
function acceptedIds(provider: string, kind: LookupKind): string[] {
  switch (provider) {
    case 'tmdb':
      return ['tmdb', 'imdb', 'tvdb'];
    case 'tvmaze':
      return ['tvmaze', 'imdb', 'tvdb'];
    case 'wikidata':
      return ['wikidata', 'imdb', 'tmdb'];
    case 'mdblist':
      return ['imdb', 'tmdb'];
    case 'omdb':
    case 'imdb':
      return ['imdb'];
    case 'fanart':
      return kind === 'movie' ? ['tmdb', 'imdb'] : ['tvdb'];
    default:
      return [provider];
  }
}

const canUse = (
  provider: MetadataProvider,
  kind: LookupKind,
  ids: Record<string, string>,
) => acceptedIds(provider.id, kind).some((key) => ids[key]);

interface Gathered {
  parts: DetailsPart[];
  problems: LookupResult['problems'];
  confidence: number;
  matched: boolean;
}

export function createMetadata(options: MetadataOptions): MetadataService {
  const disabled = new Set(options.disabled ?? []);
  const context = (
    signal?: AbortSignal,
    language = options.language,
  ): ProviderContext => ({
    language,
    country: options.country,
    keys: options.keys,
    fetch: options.fetch ?? globalThis.fetch,
    signal,
    dataDir: options.dataDir,
  });
  const isActive = (provider: MetadataProvider) =>
    !disabled.has(provider.id) &&
    (!provider.needsKey || Boolean(options.keys[provider.id])) &&
    (provider.id === 'local' || options.online);
  const supports = (provider: MetadataProvider, kind: LookupKind) =>
    provider.kinds.includes(kind) || provider.kinds.includes('anime');

  /** Ein ausgefallener Dienst darf die anderen nicht mitreißen. */
  async function attempt<T>(
    provider: MetadataProvider,
    ctx: ProviderContext,
    problems: LookupResult['problems'],
    task: () => Promise<T>,
  ): Promise<T | undefined> {
    try {
      return await task();
    } catch (error) {
      ctx.signal?.throwIfAborted();
      problems.push({
        provider: provider.id,
        message:
          error instanceof AppError
            ? error.message
            : `${provider.name} hat eine unerwartete Antwort geliefert.`,
      });
      return undefined;
    }
  }

  async function gather(
    input: LookupInput,
    ctx: ProviderContext,
    forced?: string,
  ): Promise<Gathered> {
    const { kind } = input;
    const problems: LookupResult['problems'] = [];
    const parts: DetailsPart[] = [];
    let ids: Record<string, string> = { ...input.ids };
    let searchInput = input;
    let confidence: number | undefined;
    let bestMiss = 0;

    const localDetails = isActive(local)
      ? await attempt(local, ctx, problems, () => local.fetch(input, ctx))
      : undefined;
    // Bei Handzuordnung zählt die Wahl mehr als eine vorhandene NFO.
    if (localDetails && !forced) {
      parts.push({ provider: 'local', details: localDetails });
      ids = { ...ids, ...localDetails.ids };
      searchInput = {
        ...input,
        title: localDetails.title ?? input.title,
        year: localDetails.year ?? input.year,
        ids,
      };
    }

    const run = async (provider: MetadataProvider) => {
      const details = await attempt(provider, ctx, problems, () =>
        provider.fetch({ ...searchInput, ids }, ctx),
      );
      if (!details) return;
      parts.push({ provider: provider.id, details });
      ids = { ...details.ids, ...ids };
    };

    const find = async (provider: MetadataProvider, threshold: number) => {
      const hits = await attempt(provider, ctx, problems, async () =>
        provider.search?.({ ...searchInput, ids }, ctx),
      );
      const best = hits?.[0];
      if (!best) return false;
      if (best.confidence < threshold) {
        bestMiss = Math.max(bestMiss, best.confidence);
        return false;
      }
      ids = { ...ids, [provider.id]: best.id };
      confidence = best.confidence;
      return true;
    };

    const online = PROVIDERS.filter(
      (p) => p.id !== 'local' && isActive(p) && supports(p, kind),
    );
    const chain = online.filter((p) => p.search && p !== anilist);

    if (forced === 'anilist' && online.includes(anilist)) {
      await run(anilist);
      const title = parts[0]?.details.title;
      if (title) {
        searchInput = { ...input, title, year: parts[0]?.details.year };
      }
    }
    const needsSearch =
      (!forced || forced === 'anilist') &&
      !chain.some((p) => canUse(p, kind, ids));
    if (needsSearch) {
      for (const provider of chain) {
        if (await find(provider, MATCH_THRESHOLD)) break;
      }
    }

    // Jeder Dienst liefert Kennungen, mit denen weitere anschließen können.
    const queue = online.filter((p) => p !== anilist);
    queue.sort((a, b) => Number(b.id === forced) - Number(a.id === forced));
    for (;;) {
      const next = queue.find((p) => canUse(p, kind, ids));
      if (!next) break;
      queue.splice(queue.indexOf(next), 1);
      await run(next);
    }

    if (online.includes(anilist) && !forced) {
      // Reine Wertungen sagen nichts darüber, ob der Titel erkannt ist.
      const remote = parts.filter(
        (p) => p.provider !== 'local' && p.provider !== 'imdb',
      );
      const animated = parts.some((p) =>
        p.details.genres
          ?.map(translateGenre)
          .some((g) => g === 'Animation' || g === 'Anime'),
      );
      if (ids['anilist'] || animated) await run(anilist);
      else if (remote.length === 0) {
        if (await find(anilist, ANILIST_THRESHOLD)) await run(anilist);
      }
    }

    const matched = forced
      ? parts.some((p) => p.provider === forced)
      : parts.some((p) => p.provider !== 'local' || p.details.title);

    if (localDetails && forced) {
      const conflict = Object.entries(localDetails.ids ?? {}).some(
        ([key, value]) => ids[key] !== undefined && ids[key] !== value,
      );
      const { images, seasons } = localDetails;
      parts.push({
        provider: 'local',
        details: conflict ? { images, seasons } : localDetails,
      });
    }

    return {
      parts,
      problems,
      matched,
      confidence: matched ? (confidence ?? 1) : bestMiss,
    };
  }

  function result(
    gathered: Gathered,
    ids: Record<string, string>,
    language = options.language,
  ) {
    const details = mergeDetails(gathered.parts, {}, language);
    const combined = { ...ids, ...details.ids };
    return {
      state: gathered.matched ? ('matched' as const) : ('unmatched' as const),
      confidence: gathered.confidence,
      details: { ...details, ids: combined },
      problems: gathered.problems,
    };
  }

  return {
    providers: () =>
      PROVIDERS.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        needsKey: p.needsKey,
        enabled: !disabled.has(p.id),
        kinds: [...p.kinds],
        provides: [...p.provides],
        ...(p.signupUrl && { signupUrl: p.signupUrl }),
        ...(p.attribution && { attribution: p.attribution }),
      })),

    async lookup(input, signal) {
      const gathered = await gather(input, context(signal, input.language));
      return result(gathered, input.ids, input.language);
    },

    async search(input, signal) {
      const ctx = context(signal, input.language);
      const problems: LookupResult['problems'] = [];
      const searchable = PROVIDERS.filter(
        (p) => p.search && isActive(p) && supports(p, input.kind),
      );
      const hits = await Promise.all(
        searchable.map((p) =>
          attempt(p, ctx, problems, async () => p.search?.(input, ctx)),
        ),
      );
      const found = hits.flatMap((list) => list ?? []);
      const [first] = problems;
      if (first && problems.length === searchable.length) {
        throw new UpstreamError(first.message);
      }
      return found.sort((a, b) => b.confidence - a.confidence);
    },

    async fetchById(kind, provider, id, input, signal) {
      const chosen = { ...input, kind, ids: { [provider]: id } };
      const ctx = context(signal, input.language);
      const gathered = await gather(chosen, ctx, provider);
      return result(gathered, chosen.ids, input.language);
    },

    async images(input, signal) {
      const ctx = context(signal, input.language);
      const { parts } = await gather(input, ctx);
      const all = sortByPriority(parts).flatMap((part) =>
        (part.details.images ?? []).map((image): ArtworkCandidate => ({
          ...image,
          provider: part.provider,
          previewUrl: image.previewUrl ?? image.url,
        })),
      );
      return uniqueBy(all, (image) => `${image.kind}:${image.url}`);
    },

    async person(input, signal) {
      if (!isActive(tmdb)) return undefined;
      return tmdb.person?.(input, context(signal));
    },

    async testProvider(id, signal) {
      const provider = PROVIDERS.find((p) => p.id === id);
      const answer = (ok: boolean, message: string) => ({ ok, message });
      if (!provider) return answer(false, 'Diesen Dienst gibt es nicht.');
      const ping = PINGS[id];
      if (!ping)
        return answer(true, 'Lokale Dateien brauchen keine Verbindung.');
      if (!options.online) {
        return answer(false, 'Online-Dienste sind abgeschaltet.');
      }
      if (provider.needsKey && !options.keys[id]) {
        return answer(false, 'Kein Schlüssel hinterlegt.');
      }
      try {
        return (await ping(context(signal)))
          ? answer(true, `${provider.name} antwortet.`)
          : answer(false, `${provider.name} hat nichts geliefert.`);
      } catch (error) {
        signal?.throwIfAborted();
        return answer(
          false,
          error instanceof AppError
            ? error.message
            : `${provider.name} hat eine unerwartete Antwort geliefert.`,
        );
      }
    },
  };
}
