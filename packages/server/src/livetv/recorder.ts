/** Aufträge, Serienregeln und der Zeitplan dazu. */
import { spawn, type ChildProcess } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ValidationError } from '@sonovavi/core';
import type { RecordingRow, Store } from '@sonovavi/db';
import type { Tools } from '@sonovavi/media';
import type { FastifyBaseLogger } from 'fastify';
import { recordArgs, withoutUrls } from './ffmpeg.js';
import type { Tuners } from './tuners.js';

/** Sender fangen selten pünktlich an und hören selten pünktlich auf. */
export const LEAD_MS = 60_000;
export const TRAIL_MS = 180_000;
const FOLDER_SETTING = 'livetv.recordings';

/**
 * Welche Aufträge keinen Tuner mehr bekommen: Der Reihe nach belegt jeder
 * einen Platz, ohne Vor- und Nachlauf gerechnet.
 */
export function conflicts(
  recordings: readonly RecordingRow[],
  source: (
    channelId: string | null,
  ) => { id: string; tuners: number } | undefined,
): Set<string> {
  const accepted = new Map<string, RecordingRow[]>();
  const found = new Set<string>();
  const open = recordings
    .filter((row) => row.status === 'scheduled' || row.status === 'recording')
    .sort(
      (a, b) =>
        Number(b.status === 'recording') - Number(a.status === 'recording') ||
        a.start_ms - b.start_ms ||
        a.created_at - b.created_at,
    );
  for (const row of open) {
    const tuner = source(row.channel_id);
    if (!tuner) continue;
    const taken = accepted.get(tuner.id) ?? [];
    const overlapping = taken.filter(
      (other) => other.start_ms < row.end_ms && other.end_ms > row.start_ms,
    );
    // Die höchste gleichzeitige Belegung liegt immer an einem Anfang.
    const peak = Math.max(
      0,
      ...[row.start_ms, ...overlapping.map((other) => other.start_ms)]
        .filter((at) => at >= row.start_ms)
        .map(
          (at) =>
            overlapping.filter(
              (other) => other.start_ms <= at && other.end_ms > at,
            ).length,
        ),
    );
    if (peak >= tuner.tuners) found.add(row.id);
    else accepted.set(tuner.id, [...taken, row]);
  }
  return found;
}

const safeName = (text: string) =>
  text
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 100) || 'Aufnahme';

const stamp = (ms: number) =>
  new Date(ms).toLocaleString('sv').slice(0, 16).replace(':', '-');

interface Running {
  child: ChildProcess;
  done: Promise<void>;
  /** Warum ffmpeg beendet wurde; ohne Grund ist es selbst gegangen. */
  stopped?: 'finish' | 'cancel' | 'shutdown';
}

export interface RecorderOptions {
  store: Store;
  tools: Tools;
  tuners: Tuners;
  log: FastifyBaseLogger;
  defaultFolder: string;
  /** Eine Datei ist fertig. */
  recorded(folder: string): void;
  now?: (() => number) | undefined;
}

export function createRecorder(options: RecorderOptions) {
  const { store, tools, tuners, log } = options;
  const repo = store.liveTv;
  const now = options.now ?? Date.now;
  const running = new Map<string, Running>();
  let stopping = false;

  const folder = () =>
    store.settings.get<string>(FOLDER_SETTING, '') || options.defaultFolder;

  async function writable(target: string): Promise<void> {
    try {
      await fs.mkdir(target, { recursive: true });
      await fs.access(target, constants.W_OK);
      const probe = path.join(target, `.schreibprobe-${process.pid}`);
      await fs.writeFile(probe, '');
      await fs.rm(probe);
    } catch {
      throw new ValidationError(
        'In diesen Ordner kann nicht geschrieben werden.',
      );
    }
  }

  const sourceOf = (channelId: string | null) => {
    const channel = channelId ? repo.channel(channelId) : undefined;
    return channel && repo.source(channel.source_id);
  };

  /** Trägt ein, was die Regeln aus dem Programm treffen. */
  function plan(): void {
    const time = now();
    store.transaction(() => {
      repo.clearRuled(time + LEAD_MS);
      const known = repo.recordings();
      // Dieselbe Folge nicht zweimal, ob gleichzeitig oder als Wiederholung.
      const taken = new Set(
        known.flatMap((row) => [
          `${row.title.toLowerCase()}@${row.start_ms}`,
          ...(row.subtitle && row.status !== 'failed'
            ? [`${row.title.toLowerCase()}#${row.subtitle.toLowerCase()}`]
            : []),
        ]),
      );
      for (const rule of repo.rules()) {
        for (const program of repo.titled(rule.title, rule.channel_id, time)) {
          const title = program.title.toLowerCase();
          const keys = [
            `${title}@${program.start_ms}`,
            ...(program.subtitle
              ? [`${title}#${program.subtitle.toLowerCase()}`]
              : []),
          ];
          if (keys.some((key) => taken.has(key))) continue;
          for (const key of keys) taken.add(key);
          repo.createRecording({
            channel_id: program.channel_id,
            channel_name: repo.channel(program.channel_id)?.name ?? '',
            rule_id: rule.id,
            user_id: rule.user_id,
            title: program.title,
            subtitle: program.subtitle,
            start_ms: program.start_ms,
            end_ms: program.end_ms,
          });
        }
      }
    });
  }

  const partOf = (file: string) =>
    path.join(path.dirname(file), `.${path.basename(file)}.part`);

  /** Abschluss: Aus der Teildatei wird die Aufnahme, oder es gibt keine. */
  async function finish(
    row: RecordingRow,
    status: 'done' | 'failed' | 'cancelled',
    error: string | null = null,
  ): Promise<void> {
    const part = row.file ? partOf(row.file) : undefined;
    const size = part
      ? ((await fs.stat(part).catch(() => undefined))?.size ?? 0)
      : 0;
    if (row.file && part && size > 0 && status !== 'cancelled') {
      await fs.rename(part, row.file);
      repo.updateRecording(row.id, { status: 'done', error });
      options.recorded(path.dirname(row.file));
      return;
    }
    if (part) await fs.rm(part, { force: true });
    repo.updateRecording(row.id, {
      status: status === 'done' ? 'failed' : status,
      error:
        status === 'done' ? (error ?? 'Der Sender lieferte nichts.') : error,
      file: null,
    });
  }

  async function halt(
    id: string,
    reason: NonNullable<Running['stopped']>,
  ): Promise<void> {
    const job = running.get(id);
    if (!job) return;
    job.stopped = reason;
    job.child.kill('SIGKILL');
    await job.done;
  }

  async function start(row: RecordingRow): Promise<void> {
    const channel = row.channel_id ? repo.channel(row.channel_id) : undefined;
    const source = channel && repo.source(channel.source_id);
    if (!channel || !source) {
      await finish(row, 'failed', 'Den Sender gibt es nicht mehr.');
      return;
    }
    // Im Vorlauf wird niemand verdrängt, erst zum echten Beginn.
    if (now() >= row.start_ms) {
      await tuners.makeRoom(source.id, source.tuners);
    }
    const release = tuners.take(
      {
        sourceId: source.id,
        kind: 'recording',
        evictable: () => now() >= row.end_ms,
        evict: () => halt(row.id, 'finish'),
      },
      source.tuners,
    );
    if (!release) {
      if (now() >= row.start_ms) {
        repo.updateRecording(row.id, { error: 'Kein freier Tuner.' });
      }
      return;
    }
    let file = row.file;
    try {
      if (!file) {
        const target = folder();
        await writable(target);
        file = path.join(
          target,
          `${safeName(row.title)} - ${stamp(row.start_ms)} ${row.id.slice(0, 6)}.ts`,
        );
      }
      await fs.mkdir(path.dirname(file), { recursive: true });
    } catch (error) {
      release();
      await finish(row, 'failed', (error as Error).message);
      return;
    }
    repo.updateRecording(row.id, { status: 'recording', file, error: null });
    const seconds = (row.end_ms + TRAIL_MS - now()) / 1000;
    const child = spawn(tools.ffmpeg, recordArgs(channel.url, seconds), {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', (error) => log.error({ err: error }, 'ffmpeg fehlt'));
    const closed = new Promise<void>((done) =>
      child.once('close', () => done()),
    );
    // Anhängen: Nach einem Abbruch geht es in derselben Datei weiter.
    const written = pipeline(
      child.stdout,
      createWriteStream(partOf(file), { flags: 'a' }),
    ).catch((error: unknown) => {
      stderr = String(error);
      child.kill('SIGKILL');
    });
    const job: Running = { child, done: Promise.resolve() };
    job.done = Promise.all([closed, written]).then(async () => {
      running.delete(row.id);
      release();
      const current = repo.recording(row.id);
      if (!current || job.stopped === 'shutdown') return;
      if (job.stopped === 'cancel') await finish(current, 'cancelled');
      else if (job.stopped === 'finish' || now() >= row.end_ms) {
        await finish(current, 'done');
      } else {
        const reason = withoutUrls(stderr).slice(-300);
        log.warn({ channel: channel.name, reason }, 'Aufnahme unterbrochen');
        // Der nächste Durchlauf versucht es wieder.
        repo.updateRecording(row.id, { error: 'Unterbrochen.' });
      }
    });
    running.set(row.id, job);
  }

  async function step(): Promise<void> {
    const time = now();
    for (const row of repo.recordings()) {
      if (stopping) return;
      if (row.status !== 'scheduled' && row.status !== 'recording') continue;
      if (running.has(row.id)) {
        if (time >= row.end_ms + TRAIL_MS) await halt(row.id, 'finish');
      } else if (time >= row.end_ms) {
        const gap = row.error === 'Kein freier Tuner.' ? row.error : null;
        await finish(
          row,
          row.file ? 'done' : 'failed',
          gap ?? (row.file ? row.error : 'Verpasst, der Server lief nicht.'),
        );
      } else if (time >= row.start_ms - LEAD_MS) {
        const skip = conflicts(repo.recordings(), sourceOf).has(row.id);
        if (!skip) await start(row);
        else if (time >= row.start_ms) {
          repo.updateRecording(row.id, { error: 'Kein freier Tuner.' });
        }
      }
    }
  }

  let pending: Promise<void> | undefined;
  const tick = (): Promise<void> => {
    pending ??= step()
      .catch((error: unknown) => log.error({ err: error }, 'Aufnahmeplan'))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  return {
    tick,
    plan,
    sourceOf,
    folder,
    async setFolder(target: string): Promise<void> {
      // Unter /proc und /sys dreht sich das Anlegen von Ordnern endlos.
      if (!path.isAbsolute(target) || /^\/(proc|sys)(\/|$)/.test(target)) {
        throw new ValidationError('Bitte einen vollständigen Pfad angeben.');
      }
      await writable(target);
      store.settings.set(FOLDER_SETTING, path.resolve(target));
    },
    /** Laufendes endet und bleibt erhalten, Vorgemerktes wird abgesagt. */
    async cancel(row: RecordingRow): Promise<void> {
      if (running.has(row.id)) await halt(row.id, 'finish');
      else if (row.status === 'recording') await finish(row, 'done');
      // Aus einer Regel bleibt die Absage stehen, sonst käme er gleich wieder.
      else if (row.status === 'scheduled' && row.rule_id) {
        repo.updateRecording(row.id, { status: 'cancelled' });
      } else repo.removeRecording(row.id);
    },
    /** Beim Entfernen von Quellen: ohne Sender keine Aufnahme. */
    async stopChannels(ids: Set<string>): Promise<void> {
      for (const row of repo.recordings()) {
        if (row.channel_id && ids.has(row.channel_id)) {
          await halt(row.id, 'finish');
        }
      }
    },
    async stop(): Promise<void> {
      stopping = true;
      await pending;
      await Promise.all([...running.keys()].map((id) => halt(id, 'shutdown')));
    },
  };
}
export type Recorder = ReturnType<typeof createRecorder>;
