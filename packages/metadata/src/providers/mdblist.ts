/**
 * MDBList sammelt Wertungen vieler Seiten. Form der Antwort (Stand 12/2026,
 * aus Programmen anderer abgeleitet, nicht aus der offiziellen Dokumentation):
 * `GET /{imdb|tmdb}/{movie|show}/{id}?apikey=…` mit
 * `ratings: [{ source, value, score, votes }]`; `score` ist stets 0 bis 100.
 */
import type { Rating } from '@sonovavi/core';
import { UpstreamError } from '@sonovavi/core';
import { requestJson, withQuery } from '../http.js';
import type {
  LookupInput,
  MetadataProvider,
  ProviderContext,
  TitleDetails,
} from '../types.js';
import { compact, list, obj, positive, str, type Json } from '../util.js';

interface Scale {
  source: string;
  max: number;
  /** Teiler, der `score` auf die Skala der Quelle bringt. */
  divisor?: number;
}

const SOURCES: Record<string, Scale> = {
  imdb: { source: 'IMDb', max: 10, divisor: 10 },
  tomatoes: { source: 'Rotten Tomatoes', max: 100, divisor: 1 },
  popcorn: { source: 'Rotten Tomatoes Audience', max: 100, divisor: 1 },
  tomatoesaudience: {
    source: 'Rotten Tomatoes Audience',
    max: 100,
    divisor: 1,
  },
  audience: { source: 'Rotten Tomatoes Audience', max: 100, divisor: 1 },
  metacritic: { source: 'Metacritic', max: 100, divisor: 1 },
  metacriticuser: { source: 'Metacritic User', max: 10, divisor: 10 },
  // Der Rohwert wechselte zwischen 0–5 und 0–10, `score` ist verlässlich.
  letterboxd: { source: 'Letterboxd', max: 5, divisor: 20 },
  trakt: { source: 'Trakt', max: 100, divisor: 1 },
  // Vier Sterne, meist ohne `score`.
  rogerebert: { source: 'RogerEbert', max: 4 },
  myanimelist: { source: 'MyAnimeList', max: 10, divisor: 10 },
};

/** Wo der Rohwert schon auf der Skala der Quelle steht, gilt er. */
const RAW = new Set([
  'imdb',
  'tomatoes',
  'popcorn',
  'tomatoesaudience',
  'audience',
  'metacritic',
  'trakt',
  'rogerebert',
]);

async function get(
  ctx: ProviderContext,
  provider: 'imdb' | 'tmdb',
  type: 'movie' | 'show',
  id: string,
): Promise<Json | undefined> {
  const url = withQuery(
    `https://api.mdblist.com/${provider}/${type}/${encodeURIComponent(id)}`,
    { apikey: ctx.keys['mdblist'] },
  );
  const response = await requestJson(ctx, 'mdblist', url);
  if (response === undefined) return undefined;
  const body = obj(response);
  // Manche Fehler kommen mit Status 200 im Körper.
  if (/api ?key|limit/i.test(str(body['error']) ?? '')) {
    throw new UpstreamError(
      'MDBList lehnt den Schlüssel ab oder das Tageslimit ist erreicht.',
    );
  }
  return body['error'] || body['response'] === false ? undefined : body;
}

function ratingsOf(body: Json): Rating[] {
  const found = new Map<string, Rating>();
  for (const entry of list(body['ratings'])) {
    const name = str(entry['source'])?.toLowerCase() ?? '';
    const scale = SOURCES[name];
    if (!scale || found.has(scale.source)) continue;
    const raw = RAW.has(name) ? positive(entry['value']) : undefined;
    const score = positive(entry['score']);
    const scaled =
      score !== undefined && scale.divisor
        ? Math.round((score / scale.divisor) * 100) / 100
        : undefined;
    const value = raw ?? scaled;
    if (value === undefined || value > scale.max) continue;
    found.set(
      scale.source,
      compact({
        source: scale.source,
        value,
        max: scale.max,
        votes: positive(entry['votes']),
      }),
    );
  }
  return [...found.values()];
}

async function fetchRatings(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const type = input.kind === 'movie' ? 'movie' : 'show';
  const { imdb, tmdb } = input.ids;
  const body = imdb
    ? await get(ctx, 'imdb', type, imdb)
    : tmdb
      ? await get(ctx, 'tmdb', type, tmdb)
      : undefined;
  if (!body) return undefined;
  const ratings = ratingsOf(body);
  const critic =
    ratings.find((r) => r.source === 'Rotten Tomatoes') ??
    ratings.find((r) => r.source === 'Metacritic');
  const found = str(obj(body['ids'])['imdb']);
  return compact<TitleDetails>({
    ids: found ? { imdb: found } : undefined,
    criticScore: critic?.value,
    ratings,
  });
}

export const mdblist: MetadataProvider = {
  id: 'mdblist',
  name: 'MDBList',
  description:
    'Wertungen von Kritik und Publikum: Rotten Tomatoes, Metacritic, Letterboxd, Trakt und mehr.',
  needsKey: true,
  kinds: ['movie', 'series'],
  provides: ['Bewertungen'],
  signupUrl: 'https://mdblist.com/preferences/',
  attribution: 'Wertungen über MDBList',
  fetch: fetchRatings,
};

export async function pingMdblist(ctx: ProviderContext): Promise<boolean> {
  return (await get(ctx, 'imdb', 'movie', 'tt0133093')) !== undefined;
}
