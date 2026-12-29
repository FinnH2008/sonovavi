import { normalizeRating, type CreditKind } from '@sonovavi/core';
import { requestJson, withQuery } from '../http.js';
import { rankHits, MATCH_THRESHOLD } from '../score.js';
import type {
  FoundCredit,
  FoundEpisode,
  FoundImage,
  FoundSeason,
  LookupInput,
  MetadataProvider,
  PersonDetails,
  ProviderContext,
  SearchHit,
  TitleDetails,
} from '../types.js';
import {
  compact,
  isoDate,
  list,
  many,
  minutesToMs,
  num,
  obj,
  positive,
  str,
  strings,
  uniqueBy,
  yearOf,
  type Json,
} from '../util.js';

const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p/';

async function get(
  ctx: ProviderContext,
  route: string,
  params: Record<string, string | number | undefined> = {},
): Promise<Json | undefined> {
  const key = ctx.keys['tmdb'] ?? '';
  // v4-Tokens sind JWTs und gehören in den Kopf, v3-Schlüssel in die Adresse.
  const token = key.startsWith('eyJ');
  const url = withQuery(`${API}${route}`, {
    ...params,
    api_key: token ? undefined : key,
  });
  const body = await requestJson(ctx, 'tmdb', url, {
    ...(token && { headers: { Authorization: `Bearer ${key}` } }),
  });
  return body === undefined ? undefined : obj(body);
}

function image(path: unknown, size = 'original'): string | undefined {
  const file = str(path);
  return file ? `${IMAGES}${size}${file}` : undefined;
}

const segment = (input: LookupInput) =>
  input.kind === 'movie' ? 'movie' : 'tv';

function toHit(result: Json): Omit<SearchHit, 'confidence'> {
  return compact({
    provider: 'tmdb',
    id: str(result['id']) ?? '',
    title: str(result['title']) ?? str(result['name']) ?? '',
    originalTitle:
      str(result['original_title']) ?? str(result['original_name']),
    year: yearOf(
      isoDate(result['release_date']) ?? isoDate(result['first_air_date']),
    ),
    overview: str(result['overview']),
    posterUrl: image(result['poster_path'], 'w342'),
  });
}

async function findByExternal(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<Json | undefined> {
  for (const source of ['imdb', 'tvdb'] as const) {
    const id = input.ids[source];
    if (!id) continue;
    const found = await get(ctx, `/find/${encodeURIComponent(id)}`, {
      external_source: `${source}_id`,
      language: ctx.language,
    });
    const results =
      found?.[input.kind === 'movie' ? 'movie_results' : 'tv_results'];
    const first = list(results)[0];
    if (first) return first;
  }
  return undefined;
}

async function search(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<SearchHit[]> {
  const external = await findByExternal(input, ctx);
  if (external) return [{ ...toHit(external), confidence: 1 }];
  const yearParam = input.kind === 'movie' ? 'year' : 'first_air_date_year';
  const query = async (year: number | undefined) => {
    const body = await get(ctx, `/search/${segment(input)}`, {
      query: input.title,
      language: ctx.language,
      [yearParam]: year,
    });
    return list(body?.['results']).map(toHit);
  };
  let hits = await query(input.year);
  // Das Jahr im Dateinamen ist manchmal um eins verschoben.
  if (hits.length === 0 && input.year !== undefined) {
    hits = await query(undefined);
  }
  return rankHits(input, hits);
}

function certificate(
  details: Json,
  movie: boolean,
  ctx: ProviderContext,
): string | undefined {
  const entries = list(
    obj(details[movie ? 'release_dates' : 'content_ratings'])['results'],
  );
  for (const country of [ctx.country, 'US']) {
    const entry = entries.find((item) => item['iso_3166_1'] === country);
    if (!entry) continue;
    let label: string | undefined;
    if (movie) {
      const releases = list(entry['release_dates']).filter((release) =>
        str(release['certification']),
      );
      // Typ 3 ist der Kinostart und damit die maßgebliche Freigabe.
      const cinema = releases.find((release) => release['type'] === 3);
      label = str((cinema ?? releases[0])?.['certification']);
    } else label = str(entry['rating']);
    if (label) return normalizeRating(label, country);
  }
  return undefined;
}

function trailer(details: Json, language: string): string | undefined {
  const rank = (video: Json) =>
    (video['iso_639_1'] === language
      ? 4
      : video['iso_639_1'] === 'en'
        ? 2
        : 0) + (video['official'] === true ? 1 : 0);
  const best = list(obj(details['videos'])['results'])
    .filter((video) => video['site'] === 'YouTube')
    .filter((video) => video['type'] === 'Trailer' && str(video['key']))
    .sort((a, b) => rank(b) - rank(a))[0];
  return best
    ? `https://www.youtube.com/watch?v=${str(best['key'])}`
    : undefined;
}

function images(details: Json, language: string): FoundImage[] {
  const source = obj(details['images']);
  const collect = (
    field: string,
    kind: FoundImage['kind'],
    order: (string | undefined)[],
    preview: string,
  ): FoundImage[] => {
    const rank = (entry: Json) => {
      const index = order.indexOf(str(entry['iso_639_1']));
      return index < 0 ? order.length : index;
    };
    return list(source[field])
      .filter((entry) => str(entry['file_path']))
      .filter(
        (entry) => kind !== 'logo' || str(entry['file_path'])?.endsWith('.png'),
      )
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          (num(b['vote_average']) ?? 0) - (num(a['vote_average']) ?? 0) ||
          (num(b['vote_count']) ?? 0) - (num(a['vote_count']) ?? 0),
      )
      .map((entry) =>
        compact<FoundImage>({
          kind,
          url: image(entry['file_path']) ?? '',
          previewUrl: image(entry['file_path'], preview),
          width: positive(entry['width']),
          height: positive(entry['height']),
          language: str(entry['iso_639_1']),
          score: positive(entry['vote_average']),
        }),
      );
  };
  const found = [
    ...collect('posters', 'poster', [language, 'en', undefined], 'w342'),
    ...collect('backdrops', 'backdrop', [undefined, language, 'en'], 'w780'),
    ...collect('logos', 'logo', [language, 'en', undefined], 'w300'),
  ];
  // Ohne Bilderliste bleibt wenigstens das Hauptbild.
  for (const [kind, field] of [
    ['poster', 'poster_path'],
    ['backdrop', 'backdrop_path'],
  ] as const) {
    const url = image(details[field]);
    if (url && !found.some((entry) => entry.kind === kind)) {
      found.push({ kind, url });
    }
  }
  return found;
}

const JOBS: Record<string, CreditKind> = {
  Director: 'director',
  Writer: 'writer',
  Screenplay: 'writer',
  Story: 'writer',
  Teleplay: 'writer',
  Producer: 'producer',
  'Original Music Composer': 'composer',
  Music: 'composer',
  'Director of Photography': 'camera',
  Editor: 'editor',
};

function person(
  entry: Json,
  kind: CreditKind,
  role?: string,
): FoundCredit | undefined {
  const name = str(entry['name']);
  if (!name) return undefined;
  return compact<FoundCredit>({
    name,
    kind,
    role,
    imageUrl: image(entry['profile_path'], 'h632'),
    tmdbId: str(entry['id']),
  });
}

function credits(
  cast: Json[],
  crew: Json[],
  castKind: CreditKind,
  creators: Json[] = [],
): FoundCredit[] {
  const found = [
    ...creators.map((entry) => person(entry, 'creator')),
    ...cast.slice(0, 40).map((entry) => {
      // aggregate_credits führt Rollen je Person als Liste.
      const role =
        str(entry['character']) ??
        (strings(list(entry['roles']).map((r) => r['character'])).join(' / ') ||
          undefined);
      return person(entry, castKind, role);
    }),
    ...crew.flatMap((entry) => {
      const jobs = list(entry['jobs']).map((job) => job['job']);
      return strings([entry['job'], ...jobs]).map((job) => {
        const kind = JOBS[job];
        return kind ? person(entry, kind) : undefined;
      });
    }),
  ].filter((credit) => credit !== undefined);
  return uniqueBy(found, (credit) => `${credit.kind}:${credit.name}`);
}

const STATUS: Record<string, TitleDetails['status']> = {
  Released: 'released',
  'Returning Series': 'running',
  Ended: 'ended',
  Canceled: 'canceled',
  Planned: 'planned',
  'In Production': 'planned',
  'Post Production': 'planned',
};

/** TMDB füllt fehlende Übersetzungen mit „Folge 3“ auf. */
function episodeTitle(value: unknown): string | undefined {
  const title = str(value);
  return title && !/^(?:Episode|Folge) \d+$/i.test(title) ? title : undefined;
}

async function loadSeason(
  ctx: ProviderContext,
  id: string,
  season: number,
): Promise<FoundEpisode[]> {
  const route = `/tv/${id}/season/${season}`;
  const body = await get(ctx, route, { language: ctx.language });
  const entries = list(body?.['episodes']);
  const incomplete = entries.some(
    (entry) => !str(entry['overview']) || !episodeTitle(entry['name']),
  );
  const english =
    incomplete && ctx.language !== 'en'
      ? list((await get(ctx, route, { language: 'en' }))?.['episodes'])
      : [];
  return entries.flatMap((entry): FoundEpisode[] => {
    const episode = num(entry['episode_number']);
    if (episode === undefined) return [];
    const fallback =
      english.find((item) => num(item['episode_number']) === episode) ?? {};
    const tmdb = str(entry['id']);
    return [
      compact<FoundEpisode>({
        season,
        episode,
        title: episodeTitle(entry['name']) ?? episodeTitle(fallback['name']),
        overview: str(entry['overview']) ?? str(fallback['overview']),
        airDate: isoDate(entry['air_date']),
        runtimeMs: minutesToMs(entry['runtime']),
        score: positive(entry['vote_average']),
        stillUrl: image(entry['still_path']),
        ids: tmdb ? { tmdb } : undefined,
        credits: credits(
          list(entry['guest_stars']),
          list(entry['crew']),
          'guest',
        ),
      }),
    ];
  });
}

async function fetchDetails(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  let id = input.ids['tmdb'];
  id ??= str((await findByExternal(input, ctx))?.['id']);
  if (!id) {
    const best = (await search(input, ctx))[0];
    if (best && best.confidence >= MATCH_THRESHOLD) id = best.id;
  }
  if (!id) return undefined;

  const movie = input.kind === 'movie';
  const route = `/${segment(input)}/${encodeURIComponent(id)}`;
  const append = movie
    ? 'credits,images,videos,release_dates,external_ids,keywords'
    : 'aggregate_credits,images,videos,content_ratings,external_ids,keywords';
  const languages = `${ctx.language},en,null`;
  const details = await get(ctx, route, {
    language: ctx.language,
    append_to_response: append,
    include_image_language: languages,
    include_video_language: languages,
  });
  if (!details) return undefined;

  let overview = str(details['overview']);
  if (!overview && ctx.language !== 'en') {
    overview = str((await get(ctx, route, { language: 'en' }))?.['overview']);
  }

  const external = obj(details['external_ids']);
  const ids: Record<string, string> = { tmdb: id };
  for (const [key, value] of [
    ['imdb', str(external['imdb_id']) ?? str(details['imdb_id'])],
    ['tvdb', str(external['tvdb_id'])],
    ['wikidata', str(external['wikidata_id'])],
  ] as const) {
    if (value) ids[key] = value;
  }

  const premiereDate = isoDate(
    details[movie ? 'release_date' : 'first_air_date'],
  );
  const status = STATUS[str(details['status']) ?? ''];
  const creditSource = obj(details[movie ? 'credits' : 'aggregate_credits']);
  const votes = positive(details['vote_count']);
  const score = votes ? positive(details['vote_average']) : undefined;
  const keywordSource = obj(details['keywords']);
  const belongs = obj(details['belongs_to_collection']);
  const collectionId = str(belongs['id']);
  const collectionName = str(belongs['name']);

  const seasons: FoundSeason[] = [];
  const episodes: FoundEpisode[] = [];
  for (const entry of list(details['seasons'])) {
    const season = num(entry['season_number']);
    if (season === undefined) continue;
    seasons.push(
      compact<FoundSeason>({
        season,
        title: str(entry['name']),
        overview: str(entry['overview']),
        airDate: isoDate(entry['air_date']),
        posterUrl: image(entry['poster_path']),
      }),
    );
    episodes.push(...(await loadSeason(ctx, id, season)));
  }

  return compact<TitleDetails>({
    ids,
    title: str(details['title']) ?? str(details['name']),
    originalTitle:
      str(details['original_title']) ?? str(details['original_name']),
    tagline: str(details['tagline']),
    overview,
    year: yearOf(premiereDate),
    premiereDate,
    endDate:
      status === 'ended' || status === 'canceled'
        ? isoDate(details['last_air_date'])
        : undefined,
    status,
    runtimeMs: minutesToMs(
      movie ? details['runtime'] : many(details['episode_run_time'])[0],
    ),
    ratingLabel: certificate(details, movie, ctx),
    score,
    language: str(details['original_language']),
    country:
      str(list(details['production_countries'])[0]?.['iso_3166_1']) ??
      str(many(details['origin_country'])[0]),
    homepage: str(details['homepage']),
    trailerUrl: trailer(details, ctx.language),
    genres: strings(list(details['genres']).map((g) => g['name'])),
    studios: strings(
      list(details['production_companies']).map((c) => c['name']),
    ),
    networks: strings(list(details['networks']).map((n) => n['name'])),
    keywords: strings(
      list(keywordSource[movie ? 'keywords' : 'results']).map((k) => k['name']),
    ),
    credits: credits(
      list(creditSource['cast']),
      list(creditSource['crew']),
      'actor',
      list(details['created_by']),
    ),
    ratings: score ? [{ source: 'TMDB', value: score, max: 10, votes }] : [],
    images: images(details, ctx.language),
    collection:
      collectionId && collectionName
        ? compact({
            id: `tmdb:${collectionId}`,
            name: collectionName,
            posterUrl: image(belongs['poster_path']),
            backdropUrl: image(belongs['backdrop_path']),
          })
        : undefined,
    seasons,
    episodes,
  });
}

async function fetchPerson(
  input: { name: string; tmdbId?: string },
  ctx: ProviderContext,
): Promise<PersonDetails | undefined> {
  let id = input.tmdbId;
  if (!id) {
    const found = await get(ctx, '/search/person', { query: input.name });
    // Nur gleiche Namen: eine falsche Biografie ist schlimmer als keine.
    const same = list(found?.['results']).find(
      (entry) => str(entry['name'])?.toLowerCase() === input.name.toLowerCase(),
    );
    id = str(same?.['id']);
  }
  if (!id) return undefined;
  const route = `/person/${encodeURIComponent(id)}`;
  const body = await get(ctx, route, { language: ctx.language });
  if (!body) return undefined;
  let biography = str(body['biography']);
  if (!biography && ctx.language !== 'en') {
    biography = str((await get(ctx, route, { language: 'en' }))?.['biography']);
  }
  return compact<PersonDetails>({
    biography,
    birthday: isoDate(body['birthday']),
    deathday: isoDate(body['deathday']),
    birthplace: str(body['place_of_birth']),
    imageUrl: image(body['profile_path'], 'h632'),
  });
}

export const tmdb: MetadataProvider = {
  id: 'tmdb',
  name: 'TMDB',
  description:
    'The Movie Database: deutsche Texte, Besetzung, Bilder, Trailer und Filmreihen.',
  needsKey: true,
  kinds: ['movie', 'series'],
  provides: [
    'Beschreibung',
    'Besetzung',
    'Bewertungen',
    'Bilder',
    'Trailer',
    'Filmreihen',
    'Folgen',
  ],
  signupUrl: 'https://www.themoviedb.org/settings/api',
  attribution:
    // Diesen Wortlaut verlangen die Nutzungsbedingungen von TMDB.
    'This product uses the TMDB API but is not endorsed or certified by TMDB.',
  search,
  fetch: fetchDetails,
  person: fetchPerson,
};

/** Kleinster Aufruf, der den Schlüssel prüft. */
export async function pingTmdb(ctx: ProviderContext): Promise<boolean> {
  return (await get(ctx, '/configuration')) !== undefined;
}
