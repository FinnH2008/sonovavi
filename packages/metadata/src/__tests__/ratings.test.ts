import { mkdtemp, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMetadata, type MetadataOptions } from '../lookup.js';
import { IMDB_RATINGS_URL } from '../providers/imdb.js';
import type { LookupInput } from '../types.js';
import { fakeFetch, status, type Route } from './fake.js';

const matrix: LookupInput = {
  kind: 'movie',
  title: 'The Matrix',
  ids: { imdb: 'tt0133093' },
};

/** Form wie in echten Antworten, Werte erfunden. */
const mdblistAnswer = {
  title: 'The Matrix',
  ids: { imdb: 'tt0133093', tmdb: 603 },
  ratings: [
    { source: 'imdb', value: 8.7, score: 87, votes: 2000000 },
    { source: 'metacritic', value: 73, score: 73, votes: 36 },
    { source: 'metacriticuser', value: 8.9, score: 89, votes: 4000 },
    { source: 'trakt', value: 88, score: 88, votes: 90000 },
    { source: 'tomatoes', value: 83, score: 83, votes: 207 },
    { source: 'popcorn', value: 85, score: 85, votes: 250000 },
    { source: 'tmdb', value: 82, score: 82, votes: 25000 },
    { source: 'letterboxd', value: 8.4, score: 84, votes: 1000000 },
    { source: 'rogerebert', value: 3, score: null, votes: null },
    { source: 'myanimelist', value: null, score: null, votes: null },
  ],
};
const mdblistRoute: Route = ({ url }) =>
  url.host === 'api.mdblist.com' ? mdblistAnswer : undefined;

// Absichtlich unsortiert, mit achtstelliger Kennung.
const TSV = [
  'tconst\taverageRating\tnumVotes',
  'tt10000000\t6.1\t12',
  'tt0000001\t5.7\t2100',
  'tt0133093\t8.7\t2100000',
  'tt9999999\t1.0\t5',
  '',
].join('\n');
const dataset = () => new Response(gzipSync(TSV));
const imdbRoute: Route = ({ url }) =>
  String(url) === IMDB_RATINGS_URL ? dataset() : undefined;

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'sonovavi-imdb-'));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function setup(route: Route, options: Partial<MetadataOptions> = {}) {
  const fake = fakeFetch(route);
  const metadata = createMetadata({
    keys: {},
    language: 'de',
    country: 'DE',
    online: true,
    disabled: ['wikidata', 'tvmaze', 'anilist'],
    fetch: fake.fetch,
    ...options,
  });
  const downloads = () =>
    fake.calls.filter((c) => c.url.host === 'datasets.imdbws.com').length;
  return { ...fake, metadata, downloads };
}

describe('MDBList', () => {
  it('liefert Wertungen auf der Skala der Quelle mit Herkunft', async () => {
    const { metadata, calls } = setup(mdblistRoute, {
      keys: { mdblist: 'geheim' },
    });
    const { details } = await metadata.lookup(matrix);
    expect(String(calls[0]?.url)).toBe(
      'https://api.mdblist.com/imdb/movie/tt0133093?apikey=geheim',
    );
    expect(
      details.ratings?.map((r) => [r.source, r.value, r.max, r.provider]),
    ).toEqual([
      ['IMDb', 8.7, 10, 'mdblist'],
      ['Metacritic', 73, 100, 'mdblist'],
      ['Metacritic User', 8.9, 10, 'mdblist'],
      ['Trakt', 88, 100, 'mdblist'],
      ['Rotten Tomatoes', 83, 100, 'mdblist'],
      ['Rotten Tomatoes Audience', 85, 100, 'mdblist'],
      ['Letterboxd', 4.2, 5, 'mdblist'],
      ['RogerEbert', 3, 4, 'mdblist'],
    ]);
    expect(details.criticScore).toBe(83);
    expect(details.sources).toMatchObject({ criticScore: 'mdblist' });
  });

  it('meldet ein erschöpftes Tageslimit ohne den Schlüssel', async () => {
    const { metadata } = setup(() => ({ error: 'API Limit Reached!' }), {
      keys: { mdblist: 'geheim' },
    });
    const { problems } = await metadata.lookup(matrix);
    expect(problems).toEqual([
      {
        provider: 'mdblist',
        message:
          'MDBList lehnt den Schlüssel ab oder das Tageslimit ist erreicht.',
      },
    ]);
  });
});

describe('IMDb-Datensatz', () => {
  it('lädt einmal und findet jede Kennung', async () => {
    const { metadata, downloads } = setup(imdbRoute, { dataDir });
    const rating = async (imdb: string) =>
      (await metadata.lookup({ ...matrix, ids: { imdb } })).details.ratings;
    expect(await rating('tt0133093')).toEqual([
      {
        source: 'IMDb',
        value: 8.7,
        max: 10,
        votes: 2100000,
        provider: 'imdb',
      },
    ]);
    expect((await rating('tt10000000'))?.[0]?.value).toBe(6.1);
    expect((await rating('tt0000001'))?.[0]?.value).toBe(5.7);
    expect((await rating('tt9999999'))?.[0]?.value).toBe(1);
    expect(await rating('tt0000002')).toBeUndefined();
    expect(downloads()).toBe(1);
  });

  it('behält den alten Stand, wenn das Erneuern scheitert', async () => {
    await setup(imdbRoute, { dataDir }).metadata.lookup(matrix);
    const old = new Date(Date.now() - 2 * 86_400_000);
    await utimes(path.join(dataDir, 'imdb', 'ratings.idx'), old, old);
    const { metadata, downloads } = setup(() => status(500), { dataDir });
    const first = await metadata.lookup(matrix);
    await metadata.lookup(matrix);
    expect(first.problems).toEqual([]);
    expect(first.details.ratings?.[0]?.value).toBe(8.7);
    expect(downloads()).toBe(1);
  });

  it('meldet ein gescheitertes Laden einmal und wartet dann', async () => {
    const broken = () => new Response('kein gzip');
    const { metadata, downloads } = setup(broken, { dataDir });
    expect((await metadata.lookup(matrix)).problems).toHaveLength(1);
    expect((await metadata.lookup(matrix)).problems).toEqual([]);
    expect(downloads()).toBe(1);
  });

  it('bleibt ohne Netz und wenn abgeschaltet still', async () => {
    for (const options of [{ online: false }, { disabled: ['imdb'] }]) {
      const { metadata, calls } = setup(imdbRoute, { dataDir, ...options });
      await metadata.lookup(matrix);
      expect(calls.filter((c) => c.url.host.includes('imdb'))).toEqual([]);
    }
  });
});
