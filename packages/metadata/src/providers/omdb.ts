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

async function get(ctx: ProviderContext, imdb: string): Promise<Json> {
  const url = withQuery('https://www.omdbapi.com/', {
    apikey: ctx.keys['omdb'],
    i: imdb,
  });
  const body = obj(await requestJson(ctx, 'omdb', url));
  // OMDb meldet manche Fehler mit Status 200 im Körper.
  if (/api key|limit/i.test(str(body['Error']) ?? '')) {
    throw new UpstreamError(
      'OMDb lehnt den Schlüssel ab oder das Tageslimit ist erreicht.',
    );
  }
  return body;
}

/** OMDb schreibt englisch: „Won 4 Oscars. 42 wins & 51 nominations total“. */
function awards(text: string | undefined, language: string) {
  if (!text || text === 'N/A') return undefined;
  if (language !== 'de') return text;
  const count = (pattern: RegExp) => positive(pattern.exec(text)?.[1]);
  const plural = (n: number | undefined, one: string, more: string) =>
    n === undefined ? undefined : `${n} ${n === 1 ? one : more}`;
  const parts = [
    plural(count(/Won (\d+) Oscar/i), 'Oscar', 'Oscars'),
    plural(
      count(/Nominated for (\d+) Oscar/i),
      'Oscar-Nominierung',
      'Oscar-Nominierungen',
    ),
    plural(count(/(\d+) wins?\b/i), 'Auszeichnung', 'Auszeichnungen'),
    plural(count(/(\d+) nominations?\b/i), 'Nominierung', 'Nominierungen'),
  ].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(', ') : text;
}

async function fetchRatings(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const imdb = input.ids['imdb'];
  if (!imdb) return undefined;
  const body = await get(ctx, imdb);
  if (body['Response'] !== 'True') return undefined;

  const ratings: Rating[] = [];
  const score = positive(body['imdbRating']);
  if (score) {
    ratings.push(
      compact({
        source: 'IMDb',
        value: score,
        max: 10,
        votes: positive(body['imdbVotes']),
      }),
    );
  }
  for (const entry of list(body['Ratings'])) {
    const source = str(entry['Source']);
    if (source !== 'Rotten Tomatoes' && source !== 'Metacritic') continue;
    const value = positive(/^\d+/.exec(str(entry['Value']) ?? '')?.[0]);
    if (value !== undefined) ratings.push({ source, value, max: 100 });
  }
  const critic =
    ratings.find((r) => r.source === 'Rotten Tomatoes') ??
    ratings.find((r) => r.source === 'Metacritic');

  return compact<TitleDetails>({
    ids: { imdb },
    score,
    criticScore: critic?.value,
    awards: awards(str(body['Awards']), ctx.language),
    ratings,
  });
}

export const omdb: MetadataProvider = {
  id: 'omdb',
  name: 'OMDb',
  description:
    'Ergänzt Wertungen von IMDb, Rotten Tomatoes und Metacritic sowie Auszeichnungen.',
  needsKey: true,
  kinds: ['movie', 'series'],
  provides: ['Bewertungen', 'Auszeichnungen'],
  signupUrl: 'https://www.omdbapi.com/apikey.aspx',
  attribution: 'Daten von OMDb (CC BY-NC)',
  fetch: fetchRatings,
};

export async function pingOmdb(ctx: ProviderContext): Promise<boolean> {
  return (await get(ctx, 'tt0133093'))['Response'] === 'True';
}
