import { describe, expect, it } from 'vitest';
import { createMetadata, type MetadataOptions } from '../lookup.js';
import type { LookupInput } from '../types.js';
import { fakeFetch, sleeps, status, type Route } from './fake.js';
import {
  all,
  anilistRoute,
  fanartRoute,
  omdbRoute,
  tmdbRoute,
  tvmazeRoute,
  wikidataRoute,
} from './fixtures.js';

const KEYS = { tmdb: 'geheim-tmdb', omdb: 'geheim-omdb', fanart: 'geheim-fan' };
const matrix: LookupInput = {
  kind: 'movie',
  title: 'The Matrix',
  year: 1999,
  ids: {},
};
const breakingBad: LookupInput = {
  kind: 'series',
  title: 'Breaking Bad',
  ids: {},
};

function setup(route: Route, options: Partial<MetadataOptions> = {}) {
  const fake = fakeFetch(route);
  const metadata = createMetadata({
    keys: {},
    language: 'de',
    country: 'DE',
    online: true,
    fetch: fake.fetch,
    ...options,
  });
  return { ...fake, metadata };
}

const everything = all(tmdbRoute, omdbRoute, fanartRoute, wikidataRoute);

describe('Film mit Schlüsseln', () => {
  it('führt TMDB, Wikidata, OMDb und fanart.tv mit Herkunft zusammen', async () => {
    const { metadata } = setup(everything, { keys: KEYS });
    const { state, confidence, details, problems } =
      await metadata.lookup(matrix);
    expect(problems).toEqual([]);
    expect(state).toBe('matched');
    expect(confidence).toBe(1);
    expect(details).toMatchObject({
      title: 'Matrix',
      originalTitle: 'The Matrix',
      ratingLabel: 'FSK 16',
      runtimeMs: 8_160_000,
      trailerUrl: 'https://www.youtube.com/watch?v=de1',
      // Deutsch aus Wikipedia schlägt die englische Ersatzfassung von TMDB.
      overview: 'Matrix ist ein Film über einen Hacker und die Wirklichkeit.',
      awards: '4 Oscars, 42 Auszeichnungen, 51 Nominierungen',
      criticScore: 83,
      collection: { id: 'tmdb:2344', name: 'Matrix Filmreihe' },
      ids: { tmdb: '603', imdb: 'tt0133093', wikidata: 'Q83495' },
    });
    expect(details.sources).toMatchObject({
      title: 'tmdb',
      overview: 'wikidata',
      awards: 'omdb',
      criticScore: 'omdb',
      credits: 'tmdb',
    });
    expect(details.ratings?.map((r) => r.source)).toEqual([
      'IMDb',
      'Rotten Tomatoes',
      'Metacritic',
      'TMDB',
    ]);
    expect(details).toMatchObject({
      filmingLocations: ['Sydney'],
      basedOn: ['Neuromancer'],
      budget: { amount: 63_000_000, currency: 'USD' },
      boxOffice: { amount: 467_222_728, currency: 'USD' },
    });
    const first = (kind: string) =>
      details.images?.find((image) => image.kind === kind)?.url;
    expect(first('poster')).toContain('/p-de.jpg');
    expect(first('backdrop')).toContain('/b-none.jpg');
    expect(first('logo')).toContain('/l-de.png');
    const logos = details.images?.filter((i) => i.kind === 'logo') ?? [];
    expect(logos.map((i) => i.url.split('/').pop())).toEqual([
      'l-de.png',
      'l-en.png',
      'd.png',
      'a.png',
    ]);
    expect(details.genres).toEqual(['Action', 'Science Fiction']);
  });

  it('schickt ein v4-Token als Bearer und nicht in der Adresse', async () => {
    const { metadata, calls } = setup(tmdbRoute, {
      keys: { tmdb: 'eyJ.token' },
    });
    await metadata.search(matrix);
    const call = calls.find((c) => c.url.host === 'api.themoviedb.org');
    expect(call?.headers.get('authorization')).toBe('Bearer eyJ.token');
    expect(call?.url.searchParams.has('api_key')).toBe(false);
    expect(call?.headers.get('user-agent')).toMatch(/^Sonovavi\/[\d.]+$/);
  });

  it('fragt in der Sprache der Bibliothek statt in der des Servers', async () => {
    const { metadata, calls } = setup(tmdbRoute, { keys: KEYS });
    await metadata.search({ ...matrix, language: 'fr' });
    const call = calls.find((c) => c.url.host === 'api.themoviedb.org');
    expect(call?.url.searchParams.get('language')).toBe('fr');
  });

  it('meldet unsichere Treffer als unmatched', async () => {
    const { metadata } = setup(tmdbRoute, { keys: KEYS });
    const found = await metadata.lookup({
      ...matrix,
      title: 'Urlaub an der Ostsee',
    });
    expect(found.state).toBe('unmatched');
    expect(found.confidence).toBeLessThan(0.72);
  });
});

describe('Serie mit TMDB', () => {
  it('lädt Staffeln und ergänzt fehlende deutsche Folgentexte englisch', async () => {
    const { metadata } = setup(all(tmdbRoute, tvmazeRoute), { keys: KEYS });
    const { details } = await metadata.lookup(breakingBad);
    expect(details.status).toBe('ended');
    expect(details.ratingLabel).toBe('FSK 16');
    expect(details.ids).toMatchObject({ tvdb: '81189', tvmaze: '169' });
    expect(details.episodes).toHaveLength(1);
    expect(details.episodes?.[0]).toMatchObject({
      title: 'Pilot',
      overview: 'Walter turns fifty.',
      runtimeMs: 3_480_000,
    });
    expect(details.credits?.find((c) => c.kind === 'actor')).toMatchObject({
      name: 'Bryan Cranston',
      role: 'Walter White',
      // Das fehlende Bild kommt von TVmaze.
      imageUrl: 'https://img/bc.jpg',
    });
  });
});

describe('ohne Schlüssel', () => {
  it('findet eine Serie über TVmaze', async () => {
    const { metadata, calls } = setup(tvmazeRoute);
    const { state, details } = await metadata.lookup(breakingBad);
    expect(state).toBe('matched');
    expect(details).toMatchObject({
      overview: 'Breaking Bad follows a teacher & his partner.',
      status: 'ended',
      country: 'US',
      language: 'en',
      genres: ['Drama', 'Krimi', 'Thriller'],
      networks: ['AMC'],
    });
    expect(details.episodes).toHaveLength(1);
    expect(details.sources['overview']).toBe('tvmaze');
    expect(calls.some((c) => c.url.host === 'api.themoviedb.org')).toBe(false);
  });

  it('findet einen Film über Wikidata', async () => {
    const { metadata, calls } = setup(wikidataRoute);
    const { state, details } = await metadata.lookup(matrix);
    expect(state).toBe('matched');
    expect(details).toMatchObject({
      title: 'Matrix',
      premiereDate: '1999-03-31',
      runtimeMs: 8_160_000,
      country: 'US',
      language: 'en',
      awards: '2 Oscars',
      criticScore: 88,
      genres: ['Science Fiction'],
      collection: { id: 'wikidata:Q8', name: 'Matrix-Reihe' },
      ids: { wikidata: 'Q83495', imdb: 'tt0133093', tmdb: '603' },
    });
    expect(details.credits).toEqual([
      { name: 'Lana Wachowski', kind: 'director' },
      { name: 'Keanu Reeves', kind: 'actor', role: 'Neo' },
    ]);
    expect(details.ratings).toEqual([
      { source: 'Rotten Tomatoes', value: 88, max: 100, provider: 'wikidata' },
      { source: 'Metacritic', value: 73, max: 100, provider: 'wikidata' },
    ]);
    const search = calls[0]?.url.searchParams.get('srsearch');
    expect(search).toContain('haswbstatement:P31=Q11424|P31=');
  });
});

describe('Anime', () => {
  it('nimmt AniList nur bei sehr sicherem Treffer', async () => {
    const { metadata } = setup(anilistRoute);
    const hit = await metadata.lookup({ ...breakingBad, title: 'Death Note' });
    expect(hit.state).toBe('matched');
    expect(hit.details).toMatchObject({
      score: 8.4,
      ids: { anilist: '1535' },
      originalTitle: 'デスノート',
      overview: 'A notebook.\n\n(Source: VIZ)',
    });
    expect(hit.details.credits?.[0]).toMatchObject({
      name: 'Mamoru Miyano',
      role: 'Light Yagami',
    });
    const miss = await metadata.lookup({
      ...breakingBad,
      title: 'Death Valley',
    });
    expect(miss.state).toBe('unmatched');
  });

  it('fragt AniList nicht, wenn die Serie kein Zeichentrick ist', async () => {
    const { metadata, calls } = setup(all(tvmazeRoute, anilistRoute));
    await metadata.lookup(breakingBad);
    expect(calls.some((c) => c.url.host === 'graphql.anilist.co')).toBe(false);
  });
});

describe('Ausfälle', () => {
  it('macht ohne den ausgefallenen Dienst weiter', async () => {
    const route = all((call) => {
      return call.url.host === 'api.themoviedb.org' ? status(503) : undefined;
    }, wikidataRoute);
    const { metadata, calls } = setup(route, { keys: { tmdb: 'k' } });
    const found = await metadata.lookup(matrix);
    expect(found.state).toBe('matched');
    expect(found.problems[0]).toEqual({
      provider: 'tmdb',
      message: 'TMDB antwortet gerade nicht (Fehler 503).',
    });
    const tries = calls.filter((c) => c.url.pathname === '/3/search/movie');
    expect(tries).toHaveLength(2);
  });

  it('wartet bei 429 wie gewünscht, höchstens zehn Sekunden', async () => {
    for (const [header, expected] of [
      ['2', 2000],
      ['120', 10_000],
    ] as const) {
      let limited = true;
      const { metadata } = setup((call) => {
        if (limited) {
          limited = false;
          return status(429, { 'Retry-After': header });
        }
        return tvmazeRoute(call);
      });
      sleeps.length = 0;
      const hits = await metadata.search(breakingBad);
      expect(hits.some((hit) => hit.provider === 'tvmaze')).toBe(true);
      expect(sleeps).toContain(expected);
    }
  });

  it.each([
    ['401', () => status(401)],
    ['500', () => status(500)],
    ['kaputtes JSON', () => new Response('<html>')],
    [
      'Netzfehler',
      (call: { url: URL }) => {
        throw new TypeError(`fetch failed: ${call.url.href}`);
      },
    ],
  ])('nennt bei %s nie einen Schlüssel', async (_name, route) => {
    const { metadata } = setup(route, { keys: KEYS });
    const found = await metadata.lookup({
      ...matrix,
      ids: { tmdb: '603', imdb: 'tt0133093' },
    });
    const test = await metadata.testProvider('tmdb');
    expect(found.problems.length).toBeGreaterThan(0);
    expect(test.ok).toBe(false);
    expect(JSON.stringify([found, test])).not.toContain('geheim');
  });

  it('wirft bei der Suche, wenn alle Dienste ausfallen', async () => {
    const { metadata } = setup(() => status(500));
    await expect(metadata.search(matrix)).rejects.toThrow(/antwortet gerade/);
  });

  it('gibt einen Abbruch durch den Aufrufer weiter', async () => {
    const { metadata } = setup(tvmazeRoute);
    const controller = new AbortController();
    controller.abort();
    await expect(
      metadata.lookup(breakingBad, controller.signal),
    ).rejects.toThrow();
  });
});

describe('weitere Aufrufe', () => {
  it('holt eine von Hand gewählte Zuordnung', async () => {
    const { metadata } = setup(all(tvmazeRoute, tmdbRoute), {
      keys: { tmdb: 'k' },
    });
    const found = await metadata.fetchById('series', 'tvmaze', '169', {
      ...breakingBad,
      ids: { tmdb: '1' },
    });
    expect(found.state).toBe('matched');
    expect(found.details.ids).toMatchObject({ tvmaze: '169', tmdb: '1396' });
  });

  it('listet Bilder mit Dienst', async () => {
    const { metadata } = setup(everything, { keys: KEYS });
    const images = await metadata.images(matrix);
    expect(new Set(images.map((i) => i.provider))).toEqual(
      new Set(['tmdb', 'fanart']),
    );
    expect(images.every((i) => i.previewUrl)).toBe(true);
  });

  it('beschreibt die Dienste und prüft sie', async () => {
    const { metadata } = setup(everything, {
      keys: { omdb: 'k' },
      disabled: ['fanart'],
    });
    const providers = metadata.providers();
    expect(providers.map((p) => p.id)).toEqual([
      'local',
      'tmdb',
      'tvmaze',
      'wikidata',
      'mdblist',
      'imdb',
      'omdb',
      'fanart',
      'anilist',
    ]);
    expect(providers.find((p) => p.id === 'fanart')?.enabled).toBe(false);
    expect(await metadata.testProvider('omdb')).toEqual({
      ok: true,
      message: 'OMDb antwortet.',
    });
    expect(await metadata.testProvider('tmdb')).toEqual({
      ok: false,
      message: 'Kein Schlüssel hinterlegt.',
    });
  });

  it('fragt offline niemanden', async () => {
    const { metadata, calls } = setup(everything, {
      keys: KEYS,
      online: false,
    });
    expect((await metadata.lookup(matrix)).state).toBe('unmatched');
    expect(await metadata.search(matrix)).toEqual([]);
    expect(await metadata.person({ name: 'Keanu Reeves' })).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it('holt Biografien und fällt auf Englisch zurück', async () => {
    const { metadata } = setup(
      ({ url }) => {
        if (url.pathname.endsWith('/search/person')) {
          return { results: [{ id: 6384, name: 'Keanu Reeves' }] };
        }
        return {
          biography:
            url.searchParams.get('language') === 'en' ? 'An actor.' : '',
          birthday: '1964-09-02',
          place_of_birth: 'Beirut',
        };
      },
      { keys: { tmdb: 'k' } },
    );
    expect(await metadata.person({ name: 'Keanu Reeves' })).toEqual({
      biography: 'An actor.',
      birthday: '1964-09-02',
      birthplace: 'Beirut',
    });
  });
});
