import type { FastifyBaseLogger } from 'fastify';
import { parseSubtitleSuffix, type MediaStreamInfo } from '@sonovavi/core';
import type { Library, MediaFile, Store } from '@sonovavi/db';
import { probeFile, type Tools } from '@sonovavi/media';
import type { PlannedFile } from './plan.js';
import type { ExternalSubtitle } from './walk.js';

const EXTERNAL_BASE = 1000;
/**
 * Ab hier liegen heruntergeladene Untertitel. Sie stehen nicht neben dem Film
 * und dürfen beim erneuten Einlesen deshalb nicht verschwinden.
 */
export const DOWNLOADED_BASE = 2000;
const isDownloaded = (stream: MediaStreamInfo) =>
  stream.index >= DOWNLOADED_BASE;
const PARALLEL = 2;

const CODECS: Record<string, string> = {
  '.srt': 'subrip',
  '.vtt': 'webvtt',
  '.ass': 'ass',
  '.ssa': 'ssa',
};

function externalStreams(
  subtitles: readonly ExternalSubtitle[],
): MediaStreamInfo[] {
  return subtitles.map((subtitle, i) => {
    const info = parseSubtitleSuffix(subtitle.suffix);
    return {
      index: EXTERNAL_BASE + i,
      type: 'subtitle',
      codec: CODECS[subtitle.extension] ?? 'subrip',
      isDefault: false,
      isForced: info.isForced,
      isHearingImpaired: info.isHearingImpaired,
      isTextSubtitle: true,
      externalPath: subtitle.path,
      ...(info.language && { language: info.language }),
      ...(info.title && { title: info.title }),
    };
  });
}

/** Führt `work` mit höchstens `width` gleichzeitig aus. */
export async function pool<T>(
  items: readonly T[],
  width: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        if (item !== undefined) await work(item);
      }
    }),
  );
}

/** Dateien mit gleichem Schlüssel sind Teile derselben Fassung. */
export const versionKey = (file: MediaFile): string =>
  file.part
    ? `${file.edition}|${file.quality}|${file.path.replace(/[^/\\]*$/, '')}`
    : file.id;

/** Nach dem Messen steht fest, welche Fassung die beste ist. */
export function rankVersions(store: Store, itemId: string): void {
  const files = store.files.ofItem(itemId);
  const versions = new Map<string, typeof files>();
  for (const file of files) {
    // Teile eines Films teilen sich den Rang.
    const key = versionKey(file);
    const parts = versions.get(key);
    if (parts) parts.push(file);
    else versions.set(key, [file]);
  }
  const best = [...versions.values()].sort((a, b) => {
    const [x, y] = [a[0], b[0]];
    return (
      (y?.height ?? 0) - (x?.height ?? 0) ||
      (y?.bitrate ?? 0) - (x?.bitrate ?? 0)
    );
  });
  best.forEach((parts, position) => {
    for (const file of parts) store.files.setPosition(file.id, position);
  });
  const runtime = (best[0] ?? []).reduce(
    (sum, file) => sum + file.durationMs,
    0,
  );
  if (runtime > 0) store.items.patch(itemId, { runtime_ms: runtime });
}

export interface ProbeDeps {
  store: Store;
  tools: Tools;
  log: FastifyBaseLogger;
}

export async function probeLibrary(
  { store, tools, log }: ProbeDeps,
  library: Library,
  planned: readonly PlannedFile[],
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<Set<string>> {
  const byPath = new Map(planned.map((entry) => [entry.file.path, entry]));
  const touched = new Set<string>();
  const open: string[] = [];
  for (const row of store.files.listOfLibrary(library.id)) {
    const entry = byPath.get(row.path);
    if (row.missing_since !== null || !entry) continue;
    if (row.probed_at === null) {
      open.push(row.id);
      continue;
    }
    // Untertitel kommen oft erst später dazu; das Video bleibt dabei gleich.
    const file = store.files.get(row.id);
    if (!file) continue;
    const wanted = externalStreams(entry.file.subtitles);
    const have = file.streams.filter(
      (stream) => stream.externalPath && !isDownloaded(stream),
    );
    if (JSON.stringify(have) !== JSON.stringify(wanted)) {
      store.files.saveStreams(file.id, [
        ...file.streams.filter((stream) => !stream.externalPath),
        ...wanted,
        ...file.streams.filter(isDownloaded),
      ]);
      touched.add(file.itemId);
    }
  }

  let done = 0;
  await pool(open, PARALLEL, async (fileId) => {
    signal.throwIfAborted();
    const file = store.files.get(fileId);
    const entry = file && byPath.get(file.path);
    if (!file || !entry) return;
    try {
      const probe = await probeFile(tools, file.path, signal);
      store.files.saveProbe(file.id, {
        ...probe,
        streams: [
          ...probe.streams,
          ...externalStreams(entry.file.subtitles),
          ...file.streams.filter(isDownloaded),
        ],
      });
      const tagged = probe.tags.title?.trim();
      const item = store.items.get(file.itemId);
      if (
        entry.target.unnamed &&
        tagged &&
        item?.title === entry.target.title
      ) {
        store.items.patch(item.id, { title: tagged });
      }
      touched.add(file.itemId);
    } catch (error) {
      signal.throwIfAborted();
      log.warn({ err: error, file: file.path }, 'Datei ist nicht lesbar');
    }
    done += 1;
    progress(done, open.length);
  });
  for (const itemId of touched) rankVersions(store, itemId);
  return touched;
}
