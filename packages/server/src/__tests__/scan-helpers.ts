import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { loadConfig, type ServerEvent } from '@sonovavi/core';
import { createStore, type Store } from '@sonovavi/db';
import { run } from '@sonovavi/media';
import type { LookupResult } from '@sonovavi/metadata';
import type { DataPaths, EventHub } from '../context.js';
import { createImages, type ImageDeps } from '../images/service.js';
import { createLibrary, type ScanNotify } from '../scan/scanner.js';
import type { MetadataSource } from '../scan/source.js';
import { EVERYTHING } from '../scan/sync.js';

export const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };

const nothing = () => undefined;
export const log = {
  level: 'silent',
  fatal: nothing,
  error: nothing,
  warn: nothing,
  info: nothing,
  debug: nothing,
  trace: nothing,
  silent: nothing,
  child: () => log,
} as unknown as FastifyBaseLogger;

/** Ein winziges Video; `seed` macht Größe und Inhalt unverwechselbar. */
export async function video(
  target: string,
  options: {
    seconds?: number;
    size?: string;
    seed?: number;
    audio?: string;
    extra?: string[];
  } = {},
): Promise<string> {
  const { seconds = 2, size = '64x36', seed = 1 } = options;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await run(tools.ffmpeg, [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=5:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    options.audio ?? `sine=frequency=${300 + seed * 37}:duration=${seconds}`,
    ...(options.extra ?? []),
    '-metadata',
    `comment=${'x'.repeat(seed)}`,
    '-shortest',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '10',
    '-c:a',
    'aac',
    target,
  ]);
  return target;
}

export const srt = async (file: string, lines: string[]) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    lines
      .map(
        (text, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${text}\n`,
      )
      .join('\n'),
  );
};

const unmatched = (): LookupResult => ({
  state: 'unmatched',
  confidence: 0,
  details: { sources: {} },
  problems: [],
});

export function fakeSource(
  overrides: Partial<MetadataSource> = {},
): MetadataSource {
  return {
    lookup: async () => unmatched(),
    lookupLocal: async () => unmatched(),
    fetchById: async () => unmatched(),
    search: async () => [],
    images: async () => [],
    person: async () => undefined,
    readEpisodeNfo: async () => [],
    findLocalImages: async () => [],
    ...overrides,
  };
}

export async function harness(
  options: {
    metadata?: MetadataSource;
    analysis?: boolean;
    images?: Partial<ImageDeps>;
    isBusy?: () => boolean;
    notify?: ScanNotify;
  } = {},
) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'sonovavi-'));
  const media = path.join(base, 'media');
  const data = path.join(base, 'data');
  await fs.mkdir(media);
  const paths: DataPaths = {
    database: path.join(data, 'db.sqlite'),
    images: path.join(data, 'images'),
    imageCache: path.join(data, 'cache'),
    photos: path.join(data, 'photos'),
    trickplay: path.join(data, 'trickplay'),
    transcodes: path.join(data, 'transcodes'),
    versions: path.join(data, 'versions'),
    live: path.join(data, 'live'),
    recordings: path.join(data, 'recordings'),
    intro: path.join(data, 'intro'),
    web: path.join(data, 'web'),
  };
  const store: Store = createStore(paths.database);
  const emitted: ServerEvent[] = [];
  const events: EventHub = {
    emit: (event) => emitted.push(event),
    on: () => nothing,
  };
  const images = createImages({
    store,
    tools,
    log,
    paths,
    ...options.images,
  });
  const library = createLibrary({
    store,
    tools,
    log,
    paths,
    events,
    images,
    metadata: options.metadata ?? fakeSource(),
    config: loadConfig({
      ANALYSIS_ENABLED: options.analysis ? 'true' : 'false',
      SCAN_INTERVAL_MINUTES: '0',
    }),
    ...(options.isBusy && { isBusy: options.isBusy }),
    ...(options.notify && { notify: options.notify }),
  });
  return {
    base,
    media,
    paths,
    store,
    images,
    library,
    events: emitted,
    all: (type: Parameters<typeof store.items.list>[0]['types']) =>
      store.items.list({ types: type, includeEmpty: true }, EVERYTHING),
    async close() {
      await library.stop();
      store.close();
      await fs.rm(base, { recursive: true, force: true });
    },
  };
}
export type Harness = Awaited<ReturnType<typeof harness>>;

export async function waitFor(
  done: () => boolean,
  timeoutMs = 90_000,
): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > until) throw new Error('Zeit abgelaufen');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
