/**
 * Vorab umgewandelte Fassungen: Warteschlange, ein Lauf zur Zeit mit niedriger
 * Priorität, Ablage allein im Datenordner. Ändert oder verschwindet die Quelle,
 * verschwindet auch die Fassung.
 */
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ConflictError,
  VERSION_PROFILES,
  type VersionProfileId,
} from '@sonovavi/core';
import type { MediaFile, VersionRow } from '@sonovavi/db';
import {
  buildVersionArgs,
  detectEncoder,
  isHdr,
  probeFile,
  run,
  SOFTWARE_ENCODER,
  VERSION_AUDIO_BITRATE,
  type EncoderChoice,
} from '@sonovavi/media';
import { languageKey } from '../api/present.js';
import type { AppContext } from '../context.js';
import type { ReadyVersion } from './select.js';

/** So viel bleibt auf dem Datenträger immer frei. */
const RESERVE_BYTES = 1024 ** 3;
const SWEEP_MS = 5 * 60_000;
const LIBRARY_DELAY_MS = 2000;
const OUTPUT_NAME = /^[0-9a-f]{32}\.mp4(\.part)?$/;

export type VersionContext = Pick<
  AppContext,
  'config' | 'store' | 'tools' | 'log' | 'paths' | 'events'
>;

export interface VersionOptions {
  /** Nur für Tests: freier Platz im Datenordner. */
  freeBytes?: () => Promise<number>;
}

export interface VersionService {
  start(): void;
  /** Bricht den laufenden Auftrag ab; er beginnt beim nächsten Start neu. */
  stop(): Promise<void>;
  enqueue(
    fileIds: readonly string[],
    profile: VersionProfileId,
  ): Promise<{ queued: number; skipped: number }>;
  /** Bricht ab und löscht. */
  remove(id: string): Promise<void>;
  /** Fertige, zur Quelle passende Fassungen einer Datei. */
  ready(file: MediaFile): ReadyVersion[];
  get(id: string): ReadyVersion | undefined;
  freeBytes(): Promise<number>;
  /** Räumt Fassungen ohne passende Quelle und Dateien ohne Eintrag weg. */
  reconcile(): Promise<void>;
  /** Wartet, bis die Warteschlange leer ist. */
  idle(): Promise<void>;
}

const sameSource = (row: VersionRow, file: MediaFile) =>
  file.missingSince === null &&
  file.size === row.source_size &&
  file.mtimeMs === row.source_mtime_ms;

const audioStreams = (file: MediaFile) =>
  file.streams.filter((stream) => stream.type === 'audio');

/** Passt die Datei schon zum Ziel, wäre eine Fassung nur eine Kopie. */
function alreadyFits(file: MediaFile, profile: VersionProfileId): boolean {
  const target = VERSION_PROFILES[profile];
  const video = file.streams.find((stream) => stream.type === 'video');
  return Boolean(
    video &&
    file.container === 'mp4' &&
    video.codec === 'h264' &&
    (video.bitDepth ?? 8) <= 8 &&
    !video.interlaced &&
    !isHdr(video) &&
    (video.height ?? 0) <= target.height &&
    file.bitrate > 0 &&
    file.bitrate <= target.videoBitrate + VERSION_AUDIO_BITRATE &&
    audioStreams(file).every((stream) => stream.codec === 'aac'),
  );
}

export function estimateBytes(
  file: MediaFile,
  profile: VersionProfileId,
): number {
  const bitrate =
    VERSION_PROFILES[profile].videoBitrate +
    VERSION_AUDIO_BITRATE * audioStreams(file).length;
  return Math.ceil((file.durationMs / 1000) * (bitrate / 8));
}

export function createVersions(
  context: VersionContext,
  options: VersionOptions = {},
): VersionService {
  const { config, store, tools, log, paths, events } = context;
  const directory = paths.versions;
  const outputOf = (id: string) => path.join(directory, `${id}.mp4`);
  const freeBytes =
    options.freeBytes ??
    (async () => {
      await fs.mkdir(directory, { recursive: true });
      const stats = await fs.statfs(directory);
      return stats.bavail * stats.bsize;
    });

  let worker: Promise<void> | undefined;
  let current: { id: string; abort: AbortController } | undefined;
  let stopped = false;
  let encoder: Promise<EncoderChoice> | undefined;
  let sweeper: NodeJS.Timeout | undefined;
  let pending: NodeJS.Timeout | undefined;
  let unsubscribe: (() => void) | undefined;

  async function discard(id: string): Promise<void> {
    if (current?.id === id) current.abort.abort();
    store.versions.remove(id);
    await fs.rm(outputOf(id), { force: true });
    await fs.rm(`${outputOf(id)}.part`, { force: true });
  }

  function ready(row: VersionRow, file: MediaFile): ReadyVersion | undefined {
    const target = outputOf(row.id);
    return row.status === 'done' &&
      row.meta &&
      sameSource(row, file) &&
      existsSync(target)
      ? {
          ...row,
          meta: row.meta,
          info: JSON.parse(row.meta) as ReadyVersion['info'],
          path: target,
        }
      : undefined;
  }

  async function encode(
    row: VersionRow,
    file: MediaFile,
    signal: AbortSignal,
  ): Promise<void> {
    const video = file.streams.find((stream) => stream.type === 'video');
    if (!video) throw new ConflictError('Die Datei enthält kein Bild.');
    const audio = audioStreams(file);
    // Vorne steht, was ohne eigene Wahl läuft: Nur das spielt der Browser.
    const wishes = store.users
      .list()
      .flatMap((user) => languageKey(user.audio_language) || []);
    const count = (key: string) => wishes.filter((w) => w === key).length;
    const language = [...new Set(wishes)].sort(
      (a, b) => count(b) - count(a),
    )[0];
    const rank = (stream: (typeof audio)[number]) =>
      (language && languageKey(stream.language) === language ? 0 : 2) +
      (stream.isDefault ? 0 : 1);
    const ordered = [...audio].sort((a, b) => rank(a) - rank(b));
    const target = outputOf(row.id);
    const part = `${target}.part`;
    const profile = VERSION_PROFILES[row.profile];
    encoder ??= detectEncoder(tools, config.HWACCEL, config.VAAPI_DEVICE);
    const attempt = async (choice: EncoderChoice) => {
      let shown = 0;
      await run(
        tools.ffmpeg,
        buildVersionArgs({
          input: file.path,
          output: part,
          video,
          audio: ordered,
          maxHeight: profile.height,
          videoBitrate: profile.videoBitrate,
          tonemap: isHdr(video) || video.dynamicRange === 'DOVI',
          encoder: choice,
          // Die laufende Wiedergabe braucht auch Kerne.
          threads: Math.max(1, Math.floor(os.availableParallelism() / 2)),
        }),
        {
          signal,
          background: true,
          onStdout: (stream) => {
            stream.setEncoding('utf8');
            stream.on('data', (text: string) => {
              const micro = [...text.matchAll(/^out_time_us=(\d+)/gm)].at(
                -1,
              )?.[1];
              if (!micro || !file.durationMs) return;
              const done = Math.min(
                0.99,
                Number(micro) / 1000 / file.durationMs,
              );
              // Nicht jede halbe Sekunde in die Datenbank.
              if (done - shown < 0.01 || signal.aborted) return;
              shown = done;
              store.versions.progress(row.id, done);
            });
          },
        },
      );
    };
    const chosen = await encoder;
    try {
      await attempt(chosen);
    } catch (error) {
      // Die Grafikkarte kann nicht jede Datei.
      if (signal.aborted || chosen === SOFTWARE_ENCODER) throw error;
      await attempt(SOFTWARE_ENCODER);
    }

    const probe = await probeFile(tools, part);
    const out = probe.streams.find((stream) => stream.type === 'video');
    if (!out?.width || !out.height) {
      throw new ConflictError('Die Umwandlung lieferte kein Bild.');
    }
    const source = await fs.stat(file.path);
    if (
      source.size !== row.source_size ||
      Math.round(source.mtimeMs) !== row.source_mtime_ms
    ) {
      throw new ConflictError('Die Quelle hat sich währenddessen geändert.');
    }
    if (signal.aborted) return;
    await fs.rename(part, target);
    const { size } = await fs.stat(target);
    const durationMs = probe.durationMs || file.durationMs;
    store.versions.finish(row.id, size, {
      width: out.width,
      height: out.height,
      bitrate: Math.ceil((size * 8000) / Math.max(1, durationMs)),
      durationMs,
      streams: probe.streams,
      audio: ordered.map((stream) => stream.index),
    });
  }

  async function work(): Promise<void> {
    await fs.mkdir(directory, { recursive: true });
    while (!stopped) {
      const row = store.versions.next();
      if (!row) return;
      const file = store.files.get(row.file_id);
      if (!file || !sameSource(row, file) || !existsSync(file.path)) {
        await discard(row.id);
        continue;
      }
      if ((await freeBytes()) < row.estimate + RESERVE_BYTES) {
        store.versions.fail(row.id, 'Nicht genug Platz im Datenordner.');
        continue;
      }
      // Während des Wartens kann sie abgebrochen worden sein.
      if (!store.versions.get(row.id) || stopped) continue;
      current = { id: row.id, abort: new AbortController() };
      store.versions.start(row.id);
      const { signal } = current.abort;
      try {
        await encode(row, file, signal);
      } catch (error) {
        if (!signal.aborted) {
          log.warn({ err: error, file: file.id }, 'Fassung nicht erzeugt');
          store.versions.fail(
            row.id,
            error instanceof Error ? error.message : String(error),
          );
        }
      } finally {
        current = undefined;
        await fs.rm(`${outputOf(row.id)}.part`, { force: true });
        // Abgebrochen, während die Datei an ihren Platz kam.
        if (!store.versions.get(row.id)) {
          await fs.rm(outputOf(row.id), { force: true });
        }
      }
    }
  }

  function pump(): void {
    if (stopped || worker) return;
    worker = work()
      .catch((error: unknown) => {
        log.error({ err: error }, 'Warteschlange der Fassungen angehalten');
      })
      .finally(() => {
        worker = undefined;
      });
  }

  async function reconcile(): Promise<void> {
    for (const row of store.versions.list()) {
      const file = store.files.get(row.file_id);
      const lost = row.status === 'done' && !existsSync(outputOf(row.id));
      if (!file || !sameSource(row, file) || lost) await discard(row.id);
    }
    const names = await fs.readdir(directory).catch(() => [] as string[]);
    // Erst jetzt lesen, damit nichts eben Angelegtes als Waise gilt.
    const known = new Set(store.versions.list().map((row) => row.id));
    for (const name of names) {
      if (OUTPUT_NAME.test(name) && !known.has(name.slice(0, 32))) {
        await fs.rm(path.join(directory, name), { force: true });
      }
    }
  }

  const sweep = () => {
    reconcile().catch((error: unknown) => {
      log.warn({ err: error }, 'Fassungen nicht aufgeräumt');
    });
  };

  return {
    start() {
      store.versions.requeue();
      unsubscribe = events.on((event) => {
        if (event.type !== 'library') return;
        pending ??= setTimeout(() => {
          pending = undefined;
          sweep();
        }, LIBRARY_DELAY_MS);
        pending.unref();
      });
      sweeper = setInterval(sweep, SWEEP_MS);
      sweeper.unref();
      void reconcile()
        .catch((error: unknown) => {
          log.warn({ err: error }, 'Fassungen nicht aufgeräumt');
        })
        .then(pump);
    },
    async stop() {
      stopped = true;
      clearInterval(sweeper);
      clearTimeout(pending);
      unsubscribe?.();
      current?.abort.abort();
      await worker;
    },
    async enqueue(fileIds, profile) {
      const wanted: MediaFile[] = [];
      let skipped = 0;
      for (const id of fileIds) {
        const file = store.files.get(id);
        const row = file
          ? store.versions.ofFile(id).find((entry) => entry.profile === profile)
          : undefined;
        const kept = row && row.status !== 'failed' && file;
        if (
          !file ||
          file.missingSince !== null ||
          !file.durationMs ||
          !file.streams.some((stream) => stream.type === 'video') ||
          alreadyFits(file, profile) ||
          (kept && sameSource(row, kept))
        ) {
          skipped += 1;
        } else wanted.push(file);
      }
      if (wanted.length) {
        const planned = store.versions
          .list()
          .filter((row) => row.status === 'queued' || row.status === 'running')
          .reduce((sum, row) => sum + row.estimate, 0);
        const needed = wanted.reduce(
          (sum, file) => sum + estimateBytes(file, profile),
          planned,
        );
        const free = await freeBytes();
        if (needed + RESERVE_BYTES > free) {
          const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
          throw new ConflictError(
            `Dafür reicht der Platz nicht: Gebraucht werden etwa ${gb(needed)} GB, frei sind ${gb(free)} GB.`,
          );
        }
        for (const file of wanted) {
          const old = store.versions
            .ofFile(file.id)
            .find((entry) => entry.profile === profile);
          if (old) await discard(old.id);
          store.versions.add({
            fileId: file.id,
            profile,
            estimate: estimateBytes(file, profile),
            sourceSize: file.size,
            sourceMtimeMs: file.mtimeMs,
          });
        }
        pump();
      }
      return { queued: wanted.length, skipped };
    },
    remove: discard,
    ready(file) {
      return store.versions
        .ofFile(file.id)
        .flatMap((row) => ready(row, file) ?? []);
    },
    get(id) {
      const row = store.versions.get(id);
      const file = row && store.files.get(row.file_id);
      return row && file ? ready(row, file) : undefined;
    },
    freeBytes,
    reconcile,
    async idle() {
      await worker;
    },
  };
}
