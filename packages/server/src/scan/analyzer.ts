import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import type { AdminStatus, MediaStreamInfo } from '@sonovavi/core';
import type { MediaFile, Store } from '@sonovavi/db';
import {
  analyzeVideo,
  audioFingerprint,
  readSubtitle,
  type Tools,
} from '@sonovavi/media';
import type {
  AnalysisHooks,
  DataPaths,
  EventHub,
  ImageService,
} from '../context.js';
import {
  chapterSegments,
  headLength,
  matchSeasonSegments,
  packFingerprints,
  tailLength,
} from './segments.js';

export interface AnalyzerDeps {
  store: Store;
  tools: Tools;
  log: FastifyBaseLogger;
  paths: DataPaths;
  events: EventHub;
  images: ImageService;
  enabled: boolean;
  /** Während einer Umwandlung soll nichts um den Prozessor streiten. */
  isBusy?: () => boolean;
  hooks?: AnalysisHooks;
}

const BUSY_WAIT_MS = 5000;

function quoteStreams(streams: readonly MediaStreamInfo[]): MediaStreamInfo[] {
  const usable = streams
    .filter(
      (stream) =>
        stream.type === 'subtitle' && stream.isTextSubtitle && !stream.isForced,
    )
    .sort(
      (a, b) =>
        Number(Boolean(a.isHearingImpaired)) -
        Number(Boolean(b.isHearingImpaired)),
    );
  const preferred = ['ger', 'eng'].flatMap(
    (language) => usable.find((stream) => stream.language === language) ?? [],
  );
  return preferred.length ? preferred : usable.slice(0, 1);
}

export function createAnalyzer(deps: AnalyzerDeps) {
  const { store, tools, log, paths, events, images, hooks } = deps;
  const priority: string[] = [];
  let abort: AbortController | undefined;
  let loop: Promise<void> | undefined;
  let wake: (() => void) | undefined;
  let pokes = 0;
  let current: { title: string; progress: number } | undefined;

  const emit = (itemId: string, progress: number, finished = false) =>
    events.emit({ type: 'analysis', itemId, progress, finished });

  async function indexQuotes(file: MediaFile, signal: AbortSignal) {
    const tracks: {
      language: string;
      cues: Awaited<ReturnType<typeof readSubtitle>>;
    }[] = [];
    for (const stream of quoteStreams(file.streams)) {
      try {
        tracks.push({
          language: stream.language ?? '',
          cues: await readSubtitle(tools, file.path, stream, signal),
        });
      } catch (error) {
        signal.throwIfAborted();
        log.warn(
          { err: error, file: file.path },
          'Untertitel für die Zitatsuche nicht lesbar',
        );
      }
    }
    store.transaction(() => {
      store.files.clearCues(file.id);
      for (const track of tracks) {
        store.files.saveCues(file.id, file.itemId, track.language, track.cues);
      }
      store.files.markQuotesIndexed(file.id);
    });
  }

  async function measure(file: MediaFile, signal: AbortSignal) {
    const video = file.streams.find((stream) => stream.type === 'video');
    if (!video) throw new Error('Keine Videospur');
    let reported = 0;
    const result = await analyzeVideo(tools, {
      file: file.path,
      durationMs: file.durationMs,
      video,
      trickplayDir: path.join(paths.trickplay, file.id),
      signal,
      onProgress: (ratio) => {
        const progress = Math.min(0.9, ratio * 0.9);
        if (current) current.progress = progress;
        if (progress - reported >= 0.05) {
          reported = progress;
          emit(file.itemId, progress);
        }
      },
    });
    const keyframes = Buffer.alloc(result.keyframes.length * 4);
    result.keyframes.forEach((time, i) => keyframes.writeUInt32LE(time, i * 4));
    store.files.saveLight(file.id, result.light, {
      aspect: result.aspect,
      keyframes,
      ...(result.trickplay && { trickplay: result.trickplay }),
    });

    for (const segment of store.files.segments(file.id)) {
      if (segment.source !== 'manual') {
        store.files.removeSegment(file.id, segment.kind);
      }
    }
    const { creditsStartMs } = result.light;
    if (
      creditsStartMs !== undefined &&
      file.durationMs - creditsStartMs > 20_000
    ) {
      store.files.setSegment(
        file.id,
        'outro',
        creditsStartMs,
        file.durationMs,
        'light',
      );
    }
    // Kapitelmarken stammen vom Herausgeber und gelten vor jeder Messung.
    for (const segment of chapterSegments(file.chapters, file.durationMs)) {
      store.files.setSegment(
        file.id,
        segment.kind,
        segment.startMs,
        segment.endMs,
        'chapters',
      );
    }
  }

  async function fingerprint(file: MediaFile, signal: AbortSignal) {
    let data: Buffer = Buffer.alloc(0);
    if (file.streams.some((stream) => stream.type === 'audio')) {
      try {
        const tail = tailLength(file.durationMs);
        data = packFingerprints(
          await audioFingerprint(
            tools,
            file.path,
            0,
            headLength(file.durationMs),
            signal,
          ),
          await audioFingerprint(
            tools,
            file.path,
            file.durationMs - tail,
            tail,
            signal,
          ),
        );
      } catch (error) {
        signal.throwIfAborted();
        log.warn({ err: error, file: file.path }, 'Kein Tonabdruck');
      }
    }
    // Auch leer speichern, sonst gälte die Staffel nie als vollständig.
    store.files.saveFingerprint(file.id, data);
  }

  /** Liefert false, wenn die Datei sich nicht analysieren ließ. */
  async function analyze(file: MediaFile, signal: AbortSignal) {
    const item = store.items.get(file.itemId);
    if (!item) return true;
    let ok = true;
    current = { title: item.title, progress: 0 };
    emit(item.id, 0);
    try {
      await measure(file, signal);
      await indexQuotes(file, signal);
      if (item.type === 'episode') {
        await fingerprint(file, signal);
      }
      store.files.markAnalyzed(file.id);
      if (item.type === 'episode' && item.parent_id) {
        matchSeasonSegments(store, item.parent_id);
      }
    } catch (error) {
      if (signal.aborted) return true;
      ok = false;
      log.warn({ err: error, file: file.path }, 'Analyse fehlgeschlagen');
      store.files.markAnalyzed(
        file.id,
        error instanceof Error ? error.message : String(error),
      );
      // Eine kaputte Folge darf den Vergleich der übrigen nicht aufhalten.
      if (item.type === 'episode') {
        store.files.saveFingerprint(file.id, Buffer.alloc(0));
        if (item.parent_id) matchSeasonSegments(store, item.parent_id);
      }
    }
    try {
      // Jetzt gibt es Lichtspur und Standbilder für bessere Bilder.
      for (const id of [item.id, item.series_id]) {
        if (!id) continue;
        await images.generateMissing(id);
        await images.updateColors(id);
      }
    } catch (error) {
      log.warn({ err: error, title: item.title }, 'Bilder nicht erzeugt');
    }
    emit(item.id, 1, true);
    return ok;
  }

  function nextFile(): MediaFile | undefined {
    for (let id = priority.shift(); id; id = priority.shift()) {
      const file = store.files.get(id);
      if (
        file?.probedAt &&
        file.analyzedAt === null &&
        file.missingSince === null &&
        file.durationMs > 0
      ) {
        return file;
      }
    }
    return store.files.nextForAnalysis();
  }

  async function run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const closed = hooks && !hooks.mayRun();
      if (closed) {
        current = undefined;
        hooks.idle();
      }
      if (closed || deps.isBusy?.()) {
        await sleep(BUSY_WAIT_MS, undefined, { signal }).catch(() => undefined);
        continue;
      }
      const seen = pokes;
      try {
        const file = nextFile();
        if (file) {
          hooks?.before();
          // Getrennt: Ohne Haken übersprünge „?.“ sonst die ganze Analyse.
          const ok = await analyze(file, signal);
          hooks?.after(ok);
          continue;
        }
        // Nachgereichte Untertitel brauchen keine neue Videoanalyse.
        const quotes = store.files.nextForQuotes();
        if (quotes) {
          await indexQuotes(quotes, signal);
          continue;
        }
      } catch (error) {
        if (signal.aborted) break;
        log.error({ err: error }, 'Hintergrund-Analyse gestört');
        await sleep(BUSY_WAIT_MS, undefined, { signal }).catch(() => undefined);
        continue;
      }
      current = undefined;
      if (seen !== pokes) continue;
      hooks?.idle();
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    current = undefined;
  }

  function poke(): void {
    pokes += 1;
    wake?.();
    wake = undefined;
  }

  return {
    start(): void {
      if (!deps.enabled || loop) return;
      abort = new AbortController();
      loop = fs
        .mkdir(paths.trickplay, { recursive: true })
        .then(() => (abort ? run(abort.signal) : undefined));
    },
    async stop(): Promise<void> {
      abort?.abort();
      poke();
      await loop;
      loop = undefined;
    },
    wake: poke,
    prioritize(fileId: string): void {
      priority.unshift(fileId);
      poke();
    },
    status(): AdminStatus['analysis'] {
      const { total, done, failed } = store.files.analysisProgress();
      return {
        running: current !== undefined,
        enabled: deps.enabled,
        ...(current && { current: current.title }),
        progress: current?.progress ?? 0,
        done,
        total,
        failed,
      };
    },
  };
}
