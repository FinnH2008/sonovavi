import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMetadata } from '../lookup.js';
import { findLocalImages, readEpisodeNfo } from '../providers/local.js';
import { fakeFetch } from './fake.js';
import { tmdbRoute } from './fixtures.js';

let root: string;
const file = (name: string) => path.join(root, name);

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sonovavi-nfo-'));
  await writeFile(
    file('Matrix (1999).nfo'),
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<movie>
  <title>Matrix – meine Fassung</title>
  <year>1999</year>
  <plot>Der Text aus der Datei &amp; nicht von einem Dienst.</plot>
  <mpaa>DE:FSK 16</mpaa>
  <runtime>136</runtime>
  <genre>Action / Science Fiction</genre>
  <set><name>Matrix Filmreihe</name></set>
  <uniqueid type="tmdb" default="true">603</uniqueid>
  <ratings><rating name="imdb" max="10"><value>8.7</value><votes>12</votes></rating></ratings>
  <actor><name>Keanu Reeves</name><role>Neo</role></actor>
  <director>Lana Wachowski</director>
  <trailer>plugin://plugin.video.youtube/?action=play_video&videoid=abc123</trailer>
</movie>`,
  );
  for (const name of [
    'poster.jpg',
    'Matrix (1999)-poster.jpg',
    'fanart.jpg',
    'backdrop2.jpg',
    'clearlogo.png',
    'landscape.jpg',
    'banner.jpg',
    'season01-poster.jpg',
    'season-specials-poster.jpg',
    'Serie S01E01-thumb.jpg',
    'notiz.txt',
  ]) {
    await writeFile(file(name), '');
  }
  await writeFile(
    file('Serie S01E01.nfo'),
    `<episodedetails><title>Eins</title><season>1</season><episode>1</episode>
<aired>2020-01-01</aired><runtime>45</runtime></episodedetails>
<episodedetails><title>Zwei</title><season>1</season><episode>2</episode></episodedetails>`,
  );
  await writeFile(
    file('tvshow.nfo'),
    'https://www.themoviedb.org/tv/1396-breaking-bad\nhttps://www.imdb.com/title/tt0903747/',
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const offline = createMetadata({
  keys: {},
  language: 'de',
  country: 'DE',
  online: false,
});

describe('lokale Dateien', () => {
  it('liest NFO und Bilder eines Films', async () => {
    const { state, details } = await offline.lookup({
      kind: 'movie',
      title: 'Matrix',
      ids: {},
      file: file('Matrix (1999).mkv'),
    });
    expect(state).toBe('matched');
    expect(details).toMatchObject({
      title: 'Matrix – meine Fassung',
      overview: 'Der Text aus der Datei & nicht von einem Dienst.',
      ratingLabel: 'FSK 16',
      score: 8.7,
      runtimeMs: 8_160_000,
      genres: ['Action', 'Science Fiction'],
      trailerUrl: 'https://www.youtube.com/watch?v=abc123',
      ids: { tmdb: '603' },
      collection: { name: 'Matrix Filmreihe' },
    });
    expect(details.ratings).toEqual([
      { source: 'IMDb', value: 8.7, max: 10, votes: 12, provider: 'local' },
    ]);
    expect(details.sources['title']).toBe('local');
    expect(details.images?.[0]?.url).toBe(file('Matrix (1999)-poster.jpg'));
  });

  it('ordnet Bilder ihren Arten zu', async () => {
    const images = await findLocalImages(root);
    const names = images.map((i) => `${i.kind}:${path.basename(i.url)}`);
    expect(names).toEqual([
      'poster:poster.jpg',
      'backdrop:backdrop2.jpg',
      'backdrop:fanart.jpg',
      'logo:clearlogo.png',
      'thumb:landscape.jpg',
      'banner:banner.jpg',
    ]);
  });

  it('liest Doppelfolgen und das Standbild', async () => {
    const episodes = await readEpisodeNfo(file('Serie S01E01.mkv'));
    expect(episodes).toHaveLength(2);
    expect(episodes[0]).toEqual({
      season: 1,
      episode: 1,
      title: 'Eins',
      airDate: '2020-01-01',
      runtimeMs: 2_700_000,
      stillUrl: file('Serie S01E01-thumb.jpg'),
    });
    expect(await readEpisodeNfo(file('fehlt.mkv'))).toEqual([]);
  });

  it('nimmt aus einer Adress-NFO die Kennungen und gibt sie weiter', async () => {
    const fake = fakeFetch(tmdbRoute);
    const metadata = createMetadata({
      keys: { tmdb: 'k' },
      language: 'de',
      country: 'DE',
      online: true,
      fetch: fake.fetch,
    });
    const { details } = await metadata.lookup({
      kind: 'series',
      title: 'bb',
      ids: {},
      folder: root,
    });
    expect(details.title).toBe('Breaking Bad');
    expect(fake.calls.some((c) => c.url.pathname.includes('/search/'))).toBe(
      false,
    );
    const posters = details.seasons?.map((s) => [s.season, s.posterUrl]);
    expect(posters).toEqual([
      [0, file('season-specials-poster.jpg')],
      [1, file('season01-poster.jpg')],
    ]);
  });
});
