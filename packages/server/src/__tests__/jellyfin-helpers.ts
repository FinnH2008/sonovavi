/** Kleine Mediathek mit echten Dateien für die Tests der Jellyfin-Schnittstelle. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type ItemType } from '@sonovavi/core';
import { createStore, type ItemRow, type MediaFile } from '@sonovavi/db';
import { analyzeVideo, probeFile, run } from '@sonovavi/media';
import { buildApp } from '../app.js';
import { hashSecret } from '../auth.js';
import type { LibraryService } from '../context.js';
import { resolvePaths } from '../paths.js';

export const PASSWORD = 'geheim-genug-123';
const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
const ffmpeg = (...args: string[]) =>
  run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args]);

const idle: LibraryService = {
  start: () => undefined,
  stop: () => Promise.resolve(),
  scan: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
  refreshAll: () => undefined,
  searchMatches: () => Promise.resolve([]),
  applyMatch: () => Promise.resolve(),
  searchArtwork: () => Promise.resolve([]),
  refreshPerson: () => Promise.resolve(),
  prioritizeAnalysis: () => undefined,
  reanalyze: () => undefined,
  wakeAnalysis: () => undefined,
  providerKeys: () => ({}),
  status: () => ({
    scan: { running: false, done: 0, total: 0 },
    metadata: { pending: 0, unmatched: 0 },
    analysis: {
      running: false,
      enabled: false,
      progress: 0,
      done: 0,
      total: 0,
      failed: 0,
    },
  }),
};

const video = (target: string, extra: string[] = [], seconds = 12) =>
  ffmpeg(
    '-f',
    'lavfi',
    '-i',
    `testsrc2=s=320x180:r=24:d=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    ...extra,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '48',
    '-c:a',
    'aac',
    '-shortest',
    target,
  );

const SRT = `1
00:00:01,000 --> 00:00:03,000
Hallo Welt

2
00:00:04,000 --> 00:00:06,000
Zweite Zeile
`;

export async function jellyfinServer(env: Record<string, string> = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jellyfin-'));
  const at = (name: string) => path.join(root, name);
  const config = loadConfig({
    DATA_DIR: at('data'),
    MEDIA_ROOTS: root,
    LOG_LEVEL: 'silent',
    HWACCEL: 'off',
    ANALYSIS_ENABLED: 'false',
    METADATA_ONLINE: 'false',
    ...env,
  });
  const paths = { ...resolvePaths(config), intro: at('intro') };
  await fs.mkdir(paths.intro, { recursive: true });
  await fs.mkdir(paths.images, { recursive: true });
  await fs.mkdir(paths.imageCache, { recursive: true });

  const mp4 = at('anfang.mp4');
  const mkv = at('nacht.mkv');
  const srt = at('anfang.de.srt');
  const picture = at('bild.png');
  await fs.writeFile(srt, SRT);
  await video(mp4);
  await video(mkv, ['-i', srt, '-map', '0:v', '-map', '1:a', '-map', '2:s']);
  await video(path.join(paths.intro, 'intro.mp4'), [], 2);
  await ffmpeg(
    '-f',
    'lavfi',
    '-i',
    'color=c=teal:s=600x900',
    '-frames:v',
    '1',
    picture,
  );

  const store = createStore(':memory:');
  const server = await buildApp(config, { store, paths, library: idle });
  const { app } = server;
  await app.ready();

  const movies = store.libraries.create({
    name: 'Filme',
    kind: 'movies',
    paths: [root],
  });
  const shows = store.libraries.create({
    name: 'Serien',
    kind: 'shows',
    paths: [root],
  });
  let keys = 0;
  const item = (
    type: ItemType,
    title: string,
    more: Partial<ItemRow> = {},
  ): ItemRow =>
    store.items.create({
      type,
      title,
      library_id: movies.id,
      scan_key: `k${(keys += 1)}`,
      match_state: 'matched',
      ...more,
    });
  const attach = async (itemId: string, file: string): Promise<MediaFile> => {
    // Jede Datei gehört nur zu einem Titel, also bekommt jeder eine Kopie.
    const own = at(`${itemId}${path.extname(file)}`);
    await fs.copyFile(file, own);
    const stat = await fs.stat(own);
    const row = store.files.create({
      itemId,
      path: own,
      size: stat.size,
      mtimeMs: Math.round(stat.mtimeMs),
    });
    store.files.saveProbe(row.id, await probeFile(tools, own));
    return store.files.get(row.id) ?? row;
  };
  const artwork = (itemId: string, tag: string) => {
    for (const kind of ['poster', 'backdrop', 'logo', 'thumb'] as const) {
      store.items.setImage({
        item_id: itemId,
        kind,
        position: 0,
        source: 'test',
        path: picture,
        width: 600,
        height: 900,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        tag: `${tag}-${kind}`,
      });
    }
  };

  // Ein Film ab 12 mit allem, was es an Angaben gibt.
  const film = item('movie', 'Der Anfang', {
    year: 2020,
    premiere_date: '2020-03-01',
    overview: 'Alles beginnt.',
    tagline: 'Jetzt',
    rating_label: 'FSK 12',
    rating_age: 12,
    score: 7.5,
    critic_score: 81,
    runtime_ms: 12_000,
    status: 'released',
    trailer_url: 'https://www.youtube.com/watch?v=abc',
  });
  const filmFile = await attach(film.id, mp4);
  store.files.saveStreams(filmFile.id, [
    ...filmFile.streams,
    {
      index: 2,
      type: 'subtitle',
      codec: 'subrip',
      language: 'deu',
      isDefault: false,
      isForced: false,
      isHearingImpaired: false,
      isTextSubtitle: true,
      externalPath: srt,
    },
  ]);
  artwork(film.id, 'film');
  store.items.setTags(film.id, 'genre', ['Drama']);
  store.items.setTags(film.id, 'studio', ['Lichtwerk']);
  store.items.setTags(film.id, 'keyword', ['Anfang']);
  store.items.setCredits(film.id, [
    { name: 'Ada Regie', kind: 'director' },
    { name: 'Ben Spiel', kind: 'actor', role: 'Held' },
  ]);
  store.items.setProviderIds(film.id, { tmdb: '42', imdb: 'tt0042' });
  const source = filmFile.streams.find((s) => s.type === 'video');
  if (!source) throw new Error('kein Video');
  const trickplayDir = path.join(paths.trickplay, filmFile.id);
  const analysis = await analyzeVideo(tools, {
    file: mp4,
    durationMs: filmFile.durationMs,
    video: source,
    trickplayDir,
  });
  store.files.saveLight(filmFile.id, analysis.light, {
    keyframes: Buffer.from(new Float64Array(analysis.keyframes).buffer),
    ...(analysis.trickplay && { trickplay: analysis.trickplay }),
  });
  store.files.setSegment(filmFile.id, 'intro', 1000, 3000, 'manual');

  // Ein Film ab 18, den das Kinderkonto nirgends zu Gesicht bekommen darf.
  const adult = item('movie', 'Nachtstück', {
    year: 2021,
    rating_label: 'FSK 18',
    rating_age: 18,
  });
  const adultFile = await attach(adult.id, mkv);
  artwork(adult.id, 'adult');
  store.items.setCredits(adult.id, [{ name: 'Nur Erwachsen', kind: 'actor' }]);
  const trailer = item('extra', 'Trailer', {
    parent_id: adult.id,
    extra_kind: 'trailer',
  });
  await attach(trailer.id, mp4);

  const kidsFilm = item('movie', 'Kinderstunde', {
    year: 2019,
    rating_label: 'FSK 0',
    rating_age: 0,
  });
  await attach(kidsFilm.id, mp4);
  store.items.setTags(kidsFilm.id, 'genre', ['Drama']);

  const series = item('series', 'Die Serie', {
    library_id: shows.id,
    rating_label: 'FSK 6',
    rating_age: 6,
    status: 'running',
    year: 2018,
  });
  artwork(series.id, 'series');
  const season = item('season', 'Staffel 1', {
    library_id: shows.id,
    parent_id: series.id,
    series_id: series.id,
    number: 1,
    season_number: 1,
  });
  const episodes: ItemRow[] = [];
  for (const number of [1, 2]) {
    const episode = item('episode', `Folge ${number}`, {
      library_id: shows.id,
      parent_id: season.id,
      series_id: series.id,
      season_number: 1,
      number,
    });
    await attach(episode.id, mp4);
    episodes.push(episode);
  }
  const collection = item('collection', 'Reihe', { library_id: null });
  store.items.addToCollection(collection.id, [film.id, kidsFilm.id]);

  const passwordHash = await hashSecret(PASSWORD);
  const admin = store.users.create({
    name: 'Chefin',
    passwordHash,
    isAdmin: true,
  });
  const kid = store.users.create({ name: 'Kind', passwordHash, maxAge: 6 });

  const login = async (name: string, device = 'geraet-1') => {
    const response = await app.inject({
      method: 'POST',
      url: '/Users/AuthenticateByName',
      headers: {
        authorization: `MediaBrowser Client="Test", Device="Testgerät", DeviceId="${device}", Version="1.0"`,
      },
      payload: { Username: name, Pw: PASSWORD },
    });
    const body = response.json<{ AccessToken: string }>();
    return body.AccessToken;
  };

  return {
    ...server,
    store,
    root,
    paths,
    ids: {
      movies,
      shows,
      film,
      filmFile,
      adult,
      adultFile,
      trailer,
      kidsFilm,
      series,
      season,
      episodes,
      collection,
    },
    admin,
    kid,
    login,
    async close() {
      await server.stop();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

export type JellyfinServer = Awaited<ReturnType<typeof jellyfinServer>>;
