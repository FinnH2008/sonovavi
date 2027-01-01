/** Fotobibliotheken einlesen: Ordner sind Alben, Angaben kommen aus EXIF. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import { HEIC_EXTENSIONS, PHOTO_EXTENSIONS } from '@sonovavi/core';
import type { Library, Store } from '@sonovavi/db';
import { readPhotoInfo } from '@sonovavi/media';
import type { DataPaths } from '../context.js';
import { inside } from '../media/paths.js';
import { walk, type FoundFile } from '../scan/walk.js';

const EXTENSIONS = new Set([...PHOTO_EXTENSIONS, ...HEIC_EXTENSIONS]);

export const dropPreviews = async (
  paths: Pick<DataPaths, 'photos'>,
  ids: readonly string[],
) => {
  for (const id of ids) {
    await fs.rm(path.join(paths.photos, id), { recursive: true, force: true });
  }
};

/** Wanduhr des Servers, gerechnet wie UTC, passend zu den EXIF-Zeiten. */
const wallClock = (time: number) =>
  time - new Date(time).getTimezoneOffset() * 60_000;

export async function scanPhotos(
  deps: {
    store: Store;
    log: FastifyBaseLogger;
    paths: Pick<DataPaths, 'photos'>;
  },
  library: Library,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<void> {
  const { store, log, paths } = deps;
  const found: { root: string; file: FoundFile }[] = [];
  /** Hier ließ sich nichts lesen: Was dort lag, bleibt. */
  const keep: string[] = [];
  let heic = 0;
  for (const root of library.paths) {
    const result = await walk(root, signal, EXTENSIONS);
    if (!result.available) keep.push(root);
    keep.push(...result.unreadable);
    for (const file of result.files) {
      if (HEIC_EXTENSIONS.has(path.extname(file.path).toLowerCase())) heic += 1;
      else found.push({ root, file });
    }
  }

  const known = new Map(
    store.photos.ofLibrary(library.id).map((row) => [row.path, row]),
  );
  const seen = new Set<string>();
  const stale: string[] = [];
  let unreadable = 0;
  for (const [index, { root, file }] of found.entries()) {
    signal.throwIfAborted();
    if (index % 50 === 0) {
      progress(index, found.length);
      await yieldLoop();
    }
    seen.add(file.path);
    const old = known.get(file.path);
    if (old?.size === file.size && old.mtime_ms === file.mtimeMs) continue;
    const info = await readPhotoInfo(file.path).catch(() => undefined);
    if (!info) {
      unreadable += 1;
      // Vielleicht wird gerade noch kopiert; der alte Stand bleibt.
      continue;
    }
    const turned = info.orientation >= 5;
    const folder = [
      ...(library.paths.length > 1 ? [path.basename(root)] : []),
      ...file.segments,
    ].join('/');
    if (old) stale.push(old.id);
    store.photos.save({
      library_id: library.id,
      path: file.path,
      folder,
      name: path.basename(file.path),
      size: file.size,
      mtime_ms: file.mtimeMs,
      width: turned ? info.height : info.width,
      height: turned ? info.width : info.height,
      taken_at: info.takenAt ?? wallClock(file.mtimeMs),
      camera: info.camera ?? null,
      latitude: info.latitude ?? null,
      longitude: info.longitude ?? null,
    });
  }

  const gone = [...known.values()].filter(
    (row) =>
      !seen.has(row.path) && !keep.some((folder) => inside(folder, row.path)),
  );
  store.photos.remove(gone.map((row) => row.id));
  await dropPreviews(paths, [...stale, ...gone.map((row) => row.id)]);
  progress(found.length, found.length);
  if (heic) {
    log.warn(
      { library: library.name, count: heic },
      'HEIC-Fotos übersprungen: Diese Bilder kann ffmpeg hier nicht lesen',
    );
  }
  if (unreadable) {
    log.warn(
      { library: library.name, count: unreadable },
      'Fotos nicht lesbar',
    );
  }
}
