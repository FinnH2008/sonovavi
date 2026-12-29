import { matchKey, translateGenre, type Rating } from '@sonovavi/core';
import { detectLanguage } from './language.js';
import type {
  FoundCredit,
  FoundEpisode,
  FoundImage,
  FoundSeason,
  MergedDetails,
  TitleDetails,
} from './types.js';
import { compact, strings, uniqueBy } from './util.js';

export interface DetailsPart {
  provider: string;
  details: TitleDetails;
}

/**
 * Rangfolge je Feld; `default` gilt für alles andere. Neben den Feldnamen aus
 * `TitleDetails` zählt `logo` für die Reihenfolge der Logos.
 */
export type MergePriorities = Partial<Record<string, readonly string[]>>;

const DEFAULT_ORDER = [
  'local',
  'tmdb',
  'anilist',
  'tvmaze',
  'wikidata',
  'imdb',
  'mdblist',
  'omdb',
  'fanart',
];
const MAX_GENRES = 5;

function builtIn(language: string): MergePriorities {
  return {
    logo: ['local', 'tmdb', 'fanart'],
    criticScore: ['local', 'mdblist', 'omdb', 'wikidata'],
    // Der Datensatz von IMDb ist tagesaktuell, MDBList und OMDb sammeln nur ein.
    ratings: ['local', 'imdb', 'mdblist', 'omdb', 'wikidata'],
    awards: ['local', 'omdb', 'wikidata'],
    // TVmaze kennt nur englische Titel, Wikidata auch übersetzte.
    ...(language !== 'en' && {
      title: ['local', 'tmdb', 'wikidata', 'anilist', 'tvmaze'],
    }),
  };
}

export function sortByPriority<T extends { provider: string }>(
  parts: readonly T[],
  order: readonly string[] = DEFAULT_ORDER,
): T[] {
  const rank = (provider: string) => {
    for (const [index, list] of [order, DEFAULT_ORDER].entries()) {
      const position = list.indexOf(provider);
      if (position >= 0) return index * 100 + position;
    }
    return 1000;
  };
  return [...parts].sort((a, b) => rank(a.provider) - rank(b.provider));
}

type ScalarField =
  | 'title'
  | 'originalTitle'
  | 'tagline'
  | 'year'
  | 'premiereDate'
  | 'endDate'
  | 'status'
  | 'runtimeMs'
  | 'ratingLabel'
  | 'score'
  | 'criticScore'
  | 'language'
  | 'country'
  | 'awards'
  | 'homepage'
  | 'trailerUrl'
  | 'studios'
  | 'networks'
  | 'keywords'
  | 'collection'
  | 'filmingLocations'
  | 'basedOn'
  | 'budget'
  | 'boxOffice'
  | 'awardList'
  | 'nominations';

const SCALAR_FIELDS: ScalarField[] = [
  'title',
  'originalTitle',
  'tagline',
  'year',
  'premiereDate',
  'endDate',
  'status',
  'runtimeMs',
  'ratingLabel',
  'score',
  'criticScore',
  'language',
  'country',
  'awards',
  'homepage',
  'trailerUrl',
  'studios',
  'networks',
  'keywords',
  'collection',
  'filmingLocations',
  'basedOn',
  'budget',
  'boxOffice',
  'awardList',
  'nominations',
];

/** Text in der gewünschten Sprache, sonst unbekannt, sonst irgendeiner. */
function preferredText<T>(
  values: T[],
  text: (value: T) => string | undefined,
  language: string,
): T | undefined {
  const filled = values.filter((value) => text(value));
  return (
    filled.find((v) => detectLanguage(text(v) ?? '') === language) ??
    filled.find((v) => detectLanguage(text(v) ?? '') === undefined) ??
    filled[0]
  );
}

function mergeIds(all: (Record<string, string> | undefined)[]) {
  // Rückwärts zuweisen, damit der beste Dienst zuletzt schreibt.
  return Object.assign({}, ...[...all].reverse()) as Record<string, string>;
}

/** Eine Liste mit Schauspielern ist mehr wert als nur der Stab. */
const bestCredits = (lists: FoundCredit[][]) =>
  lists.find((credits) => credits.some((c) => c.kind === 'actor')) ??
  lists.find((credits) => credits.length > 0);

function mergeCredits(lists: FoundCredit[][]): FoundCredit[] | undefined {
  const best = bestCredits(lists);
  if (!best) return undefined;
  const others = lists.flat();
  return best.map((credit) => {
    const key = matchKey(credit.name);
    const same = others.filter((other) => matchKey(other.name) === key);
    return compact<FoundCredit>({
      ...credit,
      imageUrl: credit.imageUrl ?? same.find((o) => o.imageUrl)?.imageUrl,
      tmdbId: credit.tmdbId ?? same.find((o) => o.tmdbId)?.tmdbId,
    });
  });
}

// Map.groupBy gibt es erst mit ES2024.
function groupBy<T>(values: T[], key: (value: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const group = groups.get(key(value));
    if (group) group.push(value);
    else groups.set(key(value), [value]);
  }
  return [...groups.values()];
}

function mergeSeasons(all: FoundSeason[], language: string): FoundSeason[] {
  return groupBy(all, (season) => String(season.season))
    .flatMap((seasons): FoundSeason[] => {
      const [first] = seasons;
      if (!first) return [];
      return [
        compact<FoundSeason>({
          season: first.season,
          title: seasons.find((s) => s.title)?.title,
          overview: preferredText(seasons, (s) => s.overview, language)
            ?.overview,
          airDate: seasons.find((s) => s.airDate)?.airDate,
          posterUrl: seasons.find((s) => s.posterUrl)?.posterUrl,
        }),
      ];
    })
    .sort((a, b) => a.season - b.season);
}

function mergeEpisodes(all: FoundEpisode[], language: string): FoundEpisode[] {
  return groupBy(all, (e) => `${e.season}x${e.episode}`)
    .flatMap((episodes): FoundEpisode[] => {
      const [first] = episodes;
      if (!first) return [];
      const pick = <K extends keyof FoundEpisode>(key: K) =>
        episodes.find((e) => e[key] !== undefined)?.[key];
      return [
        compact<FoundEpisode>({
          season: first.season,
          episode: first.episode,
          title: pick('title'),
          overview: preferredText(episodes, (e) => e.overview, language)
            ?.overview,
          airDate: pick('airDate'),
          runtimeMs: pick('runtimeMs'),
          score: pick('score'),
          stillUrl: pick('stillUrl'),
          ids: mergeIds(episodes.map((e) => e.ids)),
          credits: mergeCredits(episodes.map((e) => e.credits ?? [])),
        }),
      ];
    })
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function mergeDetails(
  parts: readonly DetailsPart[],
  priorities: MergePriorities = {},
  language = 'de',
): MergedDetails {
  const rules = { ...builtIn(language), ...priorities };
  const ordered = (field: string) =>
    sortByPriority(parts, rules[field] ?? rules['default']);
  const merged: TitleDetails = {};
  const sources: Record<string, string> = {};
  const providersOf = (
    list: DetailsPart[],
    has: (d: TitleDetails) => unknown,
  ) =>
    strings(list.filter((p) => has(p.details)).map((p) => p.provider)).join(
      ', ',
    );

  for (const field of SCALAR_FIELDS) {
    const part = ordered(field).find((p) => {
      const value = p.details[field];
      return Array.isArray(value) ? value.length > 0 : value !== undefined;
    });
    if (!part) continue;
    Object.assign(merged, { [field]: part.details[field] });
    sources[field] = part.provider;
  }

  const text = preferredText(
    ordered('overview'),
    (p) => p.details.overview,
    language,
  );
  if (text) {
    merged.overview = text.details.overview;
    sources['overview'] = text.provider;
  }

  const base = ordered('default');
  merged.ids = mergeIds(base.map((p) => p.details.ids));

  const genreParts = ordered('genres');
  merged.genres = uniqueBy(
    genreParts.flatMap((p) => p.details.genres ?? []).map(translateGenre),
    (genre) => genre.toLowerCase(),
  ).slice(0, MAX_GENRES);
  sources['genres'] = providersOf(genreParts, (d) => d.genres?.length);

  const creditParts = ordered('credits');
  const creditLists = creditParts.map((p) => p.details.credits ?? []);
  merged.credits = mergeCredits(creditLists);
  const chosen = bestCredits(creditLists);
  const creditPart = chosen && creditParts[creditLists.indexOf(chosen)];
  if (creditPart) sources['credits'] = creditPart.provider;

  const ratingParts = ordered('ratings');
  merged.ratings = uniqueBy<Rating>(
    ratingParts.flatMap((p) =>
      (p.details.ratings ?? []).map((rating) => ({
        ...rating,
        provider: p.provider,
      })),
    ),
    (rating) => rating.source,
  );
  sources['ratings'] = providersOf(ratingParts, (d) => d.ratings?.length);

  const imagesOf = (order: DetailsPart[], logo: boolean): FoundImage[] =>
    order
      .flatMap((p) => p.details.images ?? [])
      .filter((image) => (image.kind === 'logo') === logo);
  merged.images = uniqueBy(
    [...imagesOf(ordered('images'), false), ...imagesOf(ordered('logo'), true)],
    (image) => `${image.kind}:${image.url}`,
  );
  sources['images'] = providersOf(base, (d) => d.images?.length);

  merged.seasons = mergeSeasons(
    ordered('seasons').flatMap((p) => p.details.seasons ?? []),
    language,
  );
  sources['seasons'] = providersOf(base, (d) => d.seasons?.length);
  merged.episodes = mergeEpisodes(
    ordered('episodes').flatMap((p) => p.details.episodes ?? []),
    language,
  );
  sources['episodes'] = providersOf(base, (d) => d.episodes?.length);

  const known = Object.entries(sources).filter(([, provider]) => provider);
  return { ...compact(merged), sources: Object.fromEntries(known) };
}
