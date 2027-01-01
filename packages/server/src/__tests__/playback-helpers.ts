import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadConfig, type ServerEvent } from '@sonovavi/core';
import { createStore, type MediaFile } from '@sonovavi/db';
import { analyzeVideo, probeFile, run } from '@sonovavi/media';
import Fastify from 'fastify';
import { createPlayback, type PlaybackOptions } from '../playback/service.js';

export const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };

export const ffmpeg = (...args: string[]) =>
  run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args]);

export async function setup(
  options: PlaybackOptions = {},
  env: Record<string, string> = {},
  shared?: string,
) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playback-'));
  const transcodes = shared ?? path.join(dir, 'transcodes');
  const store = createStore(':memory:');
  const library = store.libraries.create({
    name: 'Filme',
    kind: 'movies',
    paths: [dir],
  });
  const events: ServerEvent[] = [];
  const config = loadConfig({ HWACCEL: 'off', ...env });
  const context = {
    config,
    store,
    tools,
    log: Fastify().log,
    paths: {
      database: '',
      images: '',
      imageCache: '',
      photos: '',
      trickplay: '',
      transcodes,
      versions: path.join(dir, 'versions'),
      live: '',
      recordings: '',
      intro: '',
      web: '',
    },
    events: {
      emit: (event: ServerEvent) => void events.push(event),
      on: () => () => undefined,
    },
  };
  const playback = createPlayback(context, options);

  function addMovie(title: string, file: string) {
    const item = store.items.create({
      type: 'movie',
      title,
      library_id: library.id,
      scan_key: title,
    });
    const row = store.files.create({
      itemId: item.id,
      path: file,
      size: 1,
      mtimeMs: 1,
    });
    return { item, row };
  }

  /** Liest die Datei wie die Mediathek: Spuren und Schlüsselbilder. */
  async function add(title: string, file: string) {
    const { item, row } = addMovie(title, file);
    const probe = await probeFile(tools, file);
    store.files.saveProbe(row.id, probe);
    const video = probe.streams.find((stream) => stream.type === 'video');
    if (!video) throw new Error('kein Video');
    const analysis = await analyzeVideo(tools, {
      file,
      durationMs: probe.durationMs,
      video,
    });
    const keyframes = Buffer.alloc(analysis.keyframes.length * 4);
    analysis.keyframes.forEach((ms, i) => keyframes.writeUInt32LE(ms, i * 4));
    store.files.saveLight(row.id, analysis.light, { keyframes });
    return { item, file: store.files.get(row.id) as MediaFile };
  }

  return {
    dir,
    transcodes,
    store,
    events,
    playback,
    add,
    addMovie,
    async close() {
      await playback.stop();
      store.close();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

/** Erster Zeitstempel der Bild- und Tonpakete eines Segments. */
export async function startTimes(file: string) {
  const directory = path.dirname(file);
  let target = file;
  if (file.endsWith('.m4s')) {
    target = `${file}.joined.mp4`;
    await fs.writeFile(
      target,
      Buffer.concat([
        await fs.readFile(path.join(directory, 'init.mp4')),
        await fs.readFile(file),
      ]),
    );
  }
  const first = async (stream: 'v' | 'a') => {
    const { stdout } = await promisify(execFile)('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      stream,
      '-show_entries',
      'packet=pts_time',
      '-of',
      'csv=p=0',
      target,
    ]);
    const values = stdout
      .split('\n')
      .map((line) => Number.parseFloat(line))
      .filter((value) => Number.isFinite(value));
    return values.length ? Math.min(...values) : undefined;
  };
  return { video: await first('v'), audio: await first('a') };
}

export async function duration(file: string): Promise<number> {
  const { stdout } = await run(tools.ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ]);
  return Number(stdout.toString('utf8'));
}
