import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildLightProfile, loadConfig, type LightFrame } from '@sonovavi/core';
import { probeFile, run } from '@sonovavi/media';
import { expect } from 'vitest';
import { buildApp } from '../app.js';
import type { LibraryService } from '../context.js';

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

export async function testServer(
  env: Record<string, string> = {},
  overrides: Parameters<typeof buildApp>[1] = {},
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sonovavi-api-'));
  const media = path.join(root, 'media');
  await fs.mkdir(path.join(media, 'filme'), { recursive: true });
  await fs.mkdir(path.join(media, 'serien'), { recursive: true });
  const config = loadConfig({
    DATA_DIR: path.join(root, 'data'),
    MEDIA_ROOTS: media,
    LOG_LEVEL: 'silent',
    HWACCEL: 'off',
    ANALYSIS_ENABLED: 'false',
    METADATA_ONLINE: 'false',
    ...env,
  });
  const server = await buildApp(config, { library: idle, ...overrides });
  await server.app.ready();
  return {
    ...server,
    root,
    media,
    async close() {
      await server.stop();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

export type TestServer = Awaited<ReturnType<typeof testServer>>;

export function client(server: TestServer) {
  const jar = new Map<string, string>();
  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD',
    url: string,
    body?: object | string,
    headers: Record<string, string> = {},
  ) {
    const response = await server.app.inject({
      method,
      url,
      ...(body !== undefined && { payload: body }),
      headers: {
        ...headers,
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      },
    });
    for (const cookie of response.cookies) jar.set(cookie.name, cookie.value);
    return response;
  }
  return {
    call,
    async json<T>(
      method: Parameters<typeof call>[0],
      url: string,
      body?: object,
    ): Promise<T> {
      const response = await call(method, url, body);
      expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(
        200,
      );
      return response.json<T>();
    },
  };
}

export async function makeVideo(target: string, seconds = 3): Promise<void> {
  await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=s=320x180:r=24:d=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    target,
  ]);
}

const frames = (seed: number): LightFrame[] =>
  Array.from({ length: 30 }, (_, i) => ({
    timeMs: i * 1000,
    r: (seed * 40 + i) % 255,
    g: 100,
    b: 200 - seed * 20,
    luma: 0.2 + seed * 0.05,
    saturation: 0.4,
    dark: 0.1,
    change: 0.1,
  }));

/** Legt Titel samt Datei direkt an; das Einlesen ist nicht Teil dieser Tests. */
export async function seed(server: TestServer) {
  const { store } = server.ctx;
  const films = store.libraries.create({
    name: 'Filme',
    kind: 'movies',
    paths: [path.join(server.media, 'filme')],
  });
  const shows = store.libraries.create({
    name: 'Serien',
    kind: 'shows',
    paths: [path.join(server.media, 'serien')],
  });
  const video = path.join(server.media, 'filme', 'clip.mp4');
  await makeVideo(video);
  const probe = await probeFile(server.ctx.tools, video);

  const withFile = async (itemId: string, name: string, seedValue: number) => {
    const target = path.join(server.media, 'filme', `${name}.mp4`);
    await fs.copyFile(video, target);
    const stat = await fs.stat(target);
    const file = store.files.create({
      itemId,
      path: target,
      size: stat.size,
      mtimeMs: Math.round(stat.mtimeMs),
    });
    store.files.saveProbe(file.id, probe);
    store.files.saveLight(
      file.id,
      buildLightProfile(frames(seedValue), 30_000),
      {},
    );
    return file;
  };

  const movies = [];
  for (const [index, title] of [
    'Nachtzug',
    'Sommerhaus',
    'Kinderfest',
    'Lange Nacht',
  ].entries()) {
    const item = store.items.create({
      type: 'movie',
      title,
      library_id: films.id,
      year: 2000 + index,
      match_state: 'matched',
    });
    store.items.patch(item.id, {
      score: 7.5,
      rating_age: index === 2 ? 0 : 16,
      rating_label: index === 2 ? 'FSK 0' : 'FSK 16',
      overview: 'Ein Zug fährt durch die Nacht.',
    });
    store.items.setTags(item.id, 'genre', ['Drama']);
    store.items.setProviderIds(item.id, {
      tmdb: String(100 + index),
      imdb: `tt${index}`,
    });
    movies.push({ item, file: await withFile(item.id, title, index) });
  }
  const [train, house, , night] = movies;
  if (!train || !house || !night) throw new Error('Testdaten fehlen');
  store.items.setCredits(train.item.id, [{ name: 'Ada Stern', kind: 'actor' }]);
  store.items.setCredits(house.item.id, [
    { name: 'Ada Stern', kind: 'actor' },
    { name: 'Ben Roth', kind: 'director' },
  ]);
  store.items.setCredits(night.item.id, [
    { name: 'Ben Roth', kind: 'director' },
  ]);
  store.files.saveCues(train.file.id, train.item.id, 'de', [
    { startMs: 1000, endMs: 2000, text: 'Der letzte Zug ist längst weg' },
  ]);

  const series = store.items.create({
    type: 'series',
    title: 'Hafenkante',
    library_id: shows.id,
  });
  store.items.patch(series.id, { rating_age: 16 });
  const season = store.items.create({
    type: 'season',
    title: 'Staffel 1',
    library_id: shows.id,
    parent_id: series.id,
    series_id: series.id,
    number: 1,
    season_number: 1,
  });
  const episodes = [];
  for (const number of [1, 2]) {
    const item = store.items.create({
      type: 'episode',
      title: `Folge ${number}`,
      library_id: shows.id,
      parent_id: season.id,
      series_id: series.id,
      number,
      season_number: 1,
    });
    episodes.push({
      item,
      file: await withFile(item.id, `folge${number}`, number),
    });
  }
  return { films, shows, movies, series, season, episodes };
}
