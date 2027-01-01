import { newId, WATCHED_RATIO } from '@sonovavi/core';
import type { ItemRow, MediaFile } from '@sonovavi/db';
import { detectEncoder, type EncoderChoice } from '@sonovavi/media';
import type {
  AppContext,
  NowPlayingEntry,
  PlaybackService,
  ProgressReport,
} from '../context.js';
import { createHlsManager, type Timing } from './hls.js';

export type PlaybackContext = Pick<
  AppContext,
  'config' | 'store' | 'tools' | 'log' | 'paths' | 'events'
>;

export interface PlaybackOptions {
  /** Uhr und Zeiten nur für Tests veränderbar. */
  now?: () => number;
  sweepMs?: number;
  timing?: Partial<Timing>;
  /** Beginn und Ende einer Wiedergabe, etwa für Webhooks. */
  onPlayback?: (event: 'start' | 'stop', entry: NowPlayingEntry) => void;
}

const ORPHAN_MS = 3 * 60_000;
/** Kürzeres Reinschauen kommt nicht ins Filmtagebuch. */
const DIARY_MIN_MS = 30_000;
/** So lange zählen Meldungen einer beendeten Wiedergabe nicht mehr. */
const STOPPED_MS = 60_000;

interface Watching extends NowPlayingEntry {
  diaryId: string;
  completed: boolean;
  /** Der Beginn wurde gemeldet; nur dann auch das Ende. */
  announced: boolean;
}

export function createPlayback(
  context: PlaybackContext,
  options: PlaybackOptions = {},
): PlaybackService {
  const { config, store, tools, log, paths, events } = context;
  const now = options.now ?? Date.now;
  const running = new Map<string, Watching>();
  const stopped = new Map<string, number>();

  let encoder: EncoderChoice['name'] = 'libx264';
  const detected = detectEncoder(
    tools,
    config.HWACCEL,
    config.VAAPI_DEVICE,
  ).then((choice) => {
    encoder = choice.name;
    return choice;
  });

  const keyframesOf = (fileId: string): number[] | undefined => {
    const data = store.files.light(fileId)?.keyframes;
    if (!data?.length) return undefined;
    return Array.from({ length: Math.floor(data.length / 4) }, (_, i) =>
      data.readUInt32LE(i * 4),
    );
  };

  const hls = createHlsManager({
    tools,
    directory: paths.transcodes,
    encoder: detected,
    maxTranscodes: config.MAX_TRANSCODES,
    log,
    keyframes: keyframesOf,
    ...(options.timing && { timing: options.timing }),
  });

  function creditsStart(file: MediaFile): number | undefined {
    return store.files
      .segments(file.id)
      .find(
        (segment) =>
          segment.kind === 'outro' &&
          segment.start_ms >= file.durationMs * 0.75,
      )?.start_ms;
  }

  function persist(entry: Watching, final: boolean): void {
    const { identity, item, file, positionMs } = entry;
    const userId = identity.user.id;
    const credits = creditsStart(file);
    const { finished } = store.watching.saveProgress({
      userId,
      itemId: item.id,
      positionMs,
      durationMs: file.durationMs,
      ...(credits !== undefined && { creditsStartMs: credits }),
      final,
    });
    // Wer nur ans Ende springt, hat den Film nicht gesehen.
    const doneAt = Math.min(
      credits ?? Number.POSITIVE_INFINITY,
      file.durationMs * WATCHED_RATIO,
    );
    const enough = entry.watchedMs >= Math.min(60_000, file.durationMs * 0.05);
    if (positionMs >= doneAt && enough) entry.completed = true;
    const worth = Math.min(DIARY_MIN_MS, file.durationMs * 0.05);
    if (entry.completed || (entry.watchedMs > 0 && entry.watchedMs >= worth)) {
      store.watching.savePlay({
        id: entry.diaryId,
        user_id: userId,
        item_id: item.id,
        started_at: entry.startedAt,
        ended_at: entry.updatedAt,
        watched_ms: Math.round(entry.watchedMs),
        completed: entry.completed ? 1 : 0,
        client: identity.session.client,
        device: identity.session.device_name,
        method: entry.method,
      });
    }
    if (final || finished) {
      events.emit({ type: 'userdata', userId, itemIds: [item.id] });
    }
  }

  function saveTracks(entry: Watching, report: ProgressReport): void {
    const { audioIndex, subtitleIndex } = report;
    if (audioIndex === undefined && subtitleIndex === undefined) return;
    const userId = entry.identity.user.id;
    const known = store.watching.get(userId, entry.item.id);
    store.watching.setTracks(
      userId,
      entry.item.id,
      audioIndex ?? known?.audio_index ?? null,
      subtitleIndex ?? known?.subtitle_index ?? null,
    );
  }

  function announce(event: 'start' | 'stop', entry: Watching): void {
    try {
      options.onPlayback?.(event, entry);
    } catch (error) {
      log.warn({ err: error }, 'Wiedergabe nicht gemeldet');
    }
  }

  function end(key: string, entry: Watching): void {
    running.delete(key);
    persist(entry, true);
    if (entry.announced) announce('stop', entry);
    events.emit({ type: 'playing' });
  }

  function report(input: ProgressReport): void {
    const key = `${input.identity.user.id}:${input.playSessionId}`;
    const time = now();
    const until = stopped.get(key);
    if (until !== undefined) {
      // Ein neuer Start ist eine neue Wahl; wer nur weitermeldet, zählt nicht.
      if (input.event !== 'start' && time < until) return;
      stopped.delete(key);
    }
    let entry = running.get(key);
    if (entry && entry.file.id !== input.file.id) {
      end(key, entry);
      entry = undefined;
    }
    const position = Math.max(
      0,
      Math.min(input.positionMs, input.file.durationMs || input.positionMs),
    );
    if (!entry) {
      entry = {
        playSessionId: input.playSessionId,
        diaryId: newId(),
        completed: false,
        announced: false,
        identity: input.identity,
        item: input.item,
        file: input.file,
        startedAt: time,
        updatedAt: time,
        watchedMs: 0,
        positionMs: position,
        paused: input.paused,
        method: input.method,
        reasons: input.reasons ?? [],
      };
      running.set(key, entry);
    } else {
      // Gezählt wird nur Fortschritt, der zur vergangenen Zeit passt.
      const elapsed = time - entry.updatedAt;
      const moved = position - entry.positionMs;
      if (!entry.paused && moved > 0 && moved <= elapsed * 1.5 + 3000) {
        entry.watchedMs += Math.min(moved, elapsed);
      }
      entry.identity = input.identity;
      entry.positionMs = position;
      entry.paused = input.paused;
      entry.updatedAt = time;
      entry.method = input.method;
      if (input.reasons) entry.reasons = input.reasons;
    }
    if (input.audioIndex !== undefined) entry.audioIndex = input.audioIndex;
    if (input.subtitleIndex !== undefined) {
      entry.subtitleIndex = input.subtitleIndex;
    }
    saveTracks(entry, input);
    if (!entry.announced && input.event !== 'stop') {
      entry.announced = true;
      announce('start', entry);
    }

    if (input.event === 'stop') {
      end(key, entry);
      return;
    }
    // Ein Start meldet oft Position 0 und darf die gemerkte Stelle nicht löschen.
    if (input.event === 'progress') persist(entry, false);
    events.emit({ type: 'playing' });
  }

  const sweeper = setInterval(() => {
    const limit = now() - ORPHAN_MS;
    for (const [key, entry] of running) {
      if (entry.updatedAt >= limit) continue;
      try {
        end(key, entry);
      } catch (error) {
        log.warn({ err: error }, 'Verwaiste Wiedergabe nicht gespeichert');
      }
    }
  }, options.sweepMs ?? 30_000);
  sweeper.unref();

  function resolve(
    itemId: string,
    sourceId?: string,
  ): { item: ItemRow; file: MediaFile } | undefined {
    const item = store.items.get(itemId);
    if (!item) return undefined;
    let file: MediaFile | undefined;
    if (sourceId && sourceId !== itemId) {
      const named = store.files.get(sourceId);
      // Fremde Dateien ließen die Sichtbarkeitsprüfung des Titels ins Leere laufen.
      if (named?.itemId === itemId && named.missingSince === null) file = named;
    } else file = store.files.ofItem(itemId)[0];
    return file && { item, file };
  }

  return {
    resolve,
    openHls: (key, plan) => hls.open(key, plan),
    getHls: hls.get,
    closeHls: hls.close,
    report,
    terminate(userId, playSessionId, message) {
      const key = `${userId}:${playSessionId}`;
      const entry = running.get(key);
      if (!entry) return undefined;
      for (const [old, until] of stopped) {
        if (until <= now()) stopped.delete(old);
      }
      stopped.set(key, now() + STOPPED_MS);
      end(key, entry);
      events.emit({
        type: 'stopped',
        userId,
        sessionId: playSessionId,
        ...(message && { message }),
      });
      return entry;
    },
    nowPlaying: () =>
      [...running.values()].map((entry) => ({
        playSessionId: entry.playSessionId,
        identity: entry.identity,
        item: entry.item,
        file: entry.file,
        startedAt: entry.startedAt,
        updatedAt: entry.updatedAt,
        watchedMs: Math.round(entry.watchedMs),
        positionMs: entry.positionMs,
        paused: entry.paused,
        method: entry.method,
        reasons: entry.reasons,
        ...(entry.audioIndex !== undefined && {
          audioIndex: entry.audioIndex,
        }),
        ...(entry.subtitleIndex !== undefined && {
          subtitleIndex: entry.subtitleIndex,
        }),
      })),
    canCopyVideo: (fileId) => keyframesOf(fileId) !== undefined,
    encoderName: () => encoder,
    async stop() {
      clearInterval(sweeper);
      for (const [key, entry] of running) end(key, entry);
      await hls.stop();
    },
  };
}
