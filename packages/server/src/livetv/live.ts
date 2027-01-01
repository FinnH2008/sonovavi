/** Laufende Wiedergaben: je Sender ein ffmpeg, das alle Zuschauer teilen. */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ConflictError,
  newId,
  NotFoundError,
  UpstreamError,
} from '@sonovavi/core';
import type { ChannelRow } from '@sonovavi/db';
import { detectEncoder, type Tools } from '@sonovavi/media';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '@sonovavi/core';
import { liveArgs, probeStream, withoutUrls } from './ffmpeg.js';
import type { Tuners } from './tuners.js';

/** So lange darf ein Zuschauer schweigen, bevor sein Platz frei wird. */
const IDLE_MS = 30_000;
/** So lange darf ein Sender brauchen, bis das erste Stück da ist. */
const START_MS = 30_000;
const SEGMENT_NAME = /^\d{1,9}\.ts$/;

interface Viewer {
  userId: string;
  seen: number;
}

interface Session {
  key: string;
  folder: string;
  viewers: Map<string, Viewer>;
  child?: ChildProcess;
  release: () => void;
  ready: Promise<void>;
  closed: boolean;
}

export interface LiveOptions {
  tools: Tools;
  config: Pick<AppConfig, 'HWACCEL' | 'VAAPI_DEVICE' | 'MAX_TRANSCODES'>;
  directory: string;
  tuners: Tuners;
  log: FastifyBaseLogger;
  idleMs?: number | undefined;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const exited = (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null;

export function createLive(options: LiveOptions) {
  const { tools, config, tuners, log } = options;
  const idleMs = options.idleMs ?? IDLE_MS;
  const sessions = new Map<string, Session>();
  let encoder: ReturnType<typeof detectEncoder> | undefined;

  const byKey = (key: string) =>
    [...sessions].find(([, session]) => session.key === key);

  async function close(id: string): Promise<void> {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    session.closed = true;
    const { child } = session;
    if (child && !exited(child)) {
      const gone = new Promise((done) => child.once('close', done));
      child.kill('SIGKILL');
      await gone;
    }
    session.release();
    await fs.rm(session.folder, { recursive: true, force: true });
  }

  async function startUp(
    session: Session,
    channel: ChannelRow,
    maxBitrate: number | undefined,
  ): Promise<void> {
    const failed = () =>
      new UpstreamError('Dieser Sender liefert gerade kein Bild.');
    await fs.mkdir(session.folder, { recursive: true });
    const info = await probeStream(tools, channel.url).catch(
      (error: unknown) => {
        log.warn(
          { channel: channel.name, reason: withoutUrls(String(error)) },
          'Sender nicht lesbar',
        );
        throw failed();
      },
    );
    encoder ??= detectEncoder(tools, config.HWACCEL, config.VAAPI_DEVICE);
    const playlist = path.join(session.folder, 'index.m3u8');
    const args = liveArgs({
      url: channel.url,
      info,
      encoder: await encoder,
      maxBitrate,
      playlist,
      segments: path.join(session.folder, '%d.ts'),
    });
    if (session.closed) throw failed();
    const child = spawn(tools.ffmpeg, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    session.child = child;
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', (error) => log.error({ err: error }, 'ffmpeg fehlt'));
    child.once('close', (code) => {
      if (session.closed) return;
      log.warn(
        { channel: channel.name, code, reason: withoutUrls(stderr) },
        'Sender abgebrochen',
      );
      // Der Platz ist frei, auch wenn noch niemand abgeschaltet hat.
      session.release();
    });
    const deadline = Date.now() + START_MS;
    while (Date.now() < deadline && !session.closed) {
      if (await fs.stat(playlist).catch(() => undefined)) return;
      if (exited(child)) break;
      await sleep(200);
    }
    throw failed();
  }

  function find(id: string, viewerId: string, userId: string): Session {
    const session = sessions.get(id);
    const viewer = session?.viewers.get(viewerId);
    if (!session || viewer?.userId !== userId) {
      throw new NotFoundError('Diese Wiedergabe gibt es nicht mehr.');
    }
    viewer.seen = Date.now();
    return session;
  }

  const sweeper = setInterval(
    () => {
      const limit = Date.now() - idleMs;
      for (const [id, session] of sessions) {
        for (const [viewerId, viewer] of session.viewers) {
          if (viewer.seen < limit) session.viewers.delete(viewerId);
        }
        if (!session.viewers.size) void close(id);
      }
    },
    Math.min(5000, idleMs),
  );
  sweeper.unref();

  return {
    async open(
      channel: ChannelRow,
      capacity: number,
      userId: string,
      maxBitrate: number | undefined,
    ): Promise<{ sessionId: string; viewerId: string }> {
      const key = `${channel.id}:${maxBitrate ?? ''}`;
      let [sessionId, session] = byKey(key) ?? [];
      if (session?.child && exited(session.child) && sessionId) {
        await close(sessionId);
        [sessionId, session] = byKey(key) ?? [];
      }
      if (!session || !sessionId) {
        const id = newId();
        if (sessions.size >= config.MAX_TRANSCODES * 2) {
          throw new ConflictError('Gerade laufen zu viele Wiedergaben.');
        }
        const release = tuners.take(
          {
            sourceId: channel.source_id,
            kind: 'live',
            evictable: () => true,
            evict: () => close(id),
          },
          capacity,
        );
        if (!release) {
          throw new ConflictError(
            'Alle Tuner sind belegt. Beende eine Wiedergabe oder Aufnahme.',
          );
        }
        const opened: Session = {
          key,
          folder: path.join(options.directory, id),
          viewers: new Map(),
          release,
          ready: Promise.resolve(),
          closed: false,
        };
        sessions.set(id, opened);
        opened.ready = startUp(opened, channel, maxBitrate);
        opened.ready.catch(() => close(id));
        sessionId = id;
        session = opened;
      }
      const viewerId = newId();
      // Während des Starts zählt der Zuschauer als anwesend.
      session.viewers.set(viewerId, { userId, seen: Infinity });
      await session.ready;
      const viewer = session.viewers.get(viewerId);
      if (viewer) viewer.seen = Date.now();
      return { sessionId, viewerId };
    },
    async playlist(
      id: string,
      viewerId: string,
      userId: string,
    ): Promise<string> {
      const session = find(id, viewerId, userId);
      if (!session.child || exited(session.child)) {
        throw new UpstreamError('Der Sender ist abgebrochen.');
      }
      return fs.readFile(path.join(session.folder, 'index.m3u8'), 'utf8');
    },
    async segment(
      id: string,
      viewerId: string,
      userId: string,
      name: string,
    ): Promise<string> {
      const session = find(id, viewerId, userId);
      const file = path.join(session.folder, name);
      if (
        !SEGMENT_NAME.test(name) ||
        !(await fs.stat(file).catch(() => undefined))
      ) {
        throw new NotFoundError();
      }
      return file;
    },
    async leave(id: string, viewerId: string, userId: string): Promise<void> {
      const session = sessions.get(id);
      if (session?.viewers.get(viewerId)?.userId !== userId) return;
      session.viewers.delete(viewerId);
      if (!session.viewers.size) await close(id);
    },
    /** Beim Entfernen einer Quelle. */
    async closeSource(channelIds: Set<string>): Promise<void> {
      for (const [id, session] of sessions) {
        if (channelIds.has(session.key.split(':')[0] ?? '')) await close(id);
      }
    },
    async stop(): Promise<void> {
      clearInterval(sweeper);
      await Promise.all([...sessions.keys()].map(close));
    },
  };
}
export type Live = ReturnType<typeof createLive>;
