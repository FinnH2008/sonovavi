/**
 * Vorschaubilder im Datenordner, erst beim ersten Ansehen erzeugt. Originale
 * werden nur gelesen.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { NotFoundError } from '@sonovavi/core';
import type { Library, PhotoRow } from '@sonovavi/db';
import { renderPhoto } from '@sonovavi/media';
import type { AppContext } from '../context.js';
import { inside } from '../media/paths.js';

export const PREVIEW_SIZES = { thumb: 480, preview: 1920 } as const;
export type PreviewKind = keyof typeof PREVIEW_SIZES;
const PARALLEL = 2;

export const photoTag = (photo: PhotoRow) =>
  `${photo.mtime_ms.toString(36)}-${photo.size.toString(36)}`;

/** Der echte Ort muss noch in der Bibliothek liegen, auch über Verweise. */
export async function originalPath(
  library: Library,
  photo: PhotoRow,
): Promise<string> {
  const real = await fs.realpath(photo.path).catch(() => undefined);
  if (real && library.paths.some((root) => inside(root, photo.path))) {
    for (const root of library.paths) {
      const folder = await fs.realpath(root).catch(() => undefined);
      if (folder && inside(folder, real) && (await fs.stat(real)).isFile()) {
        return real;
      }
    }
  }
  throw new NotFoundError('Diese Datei ist nicht mehr da.');
}

export function createPreviews(ctx: AppContext) {
  const pending = new Map<string, Promise<void>>();
  /** Was einmal scheiterte, wird bis zum Neustart nicht wieder versucht. */
  const failed = new Set<string>();
  const waiting: (() => void)[] = [];
  let running = 0;

  async function limited(work: () => Promise<void>): Promise<void> {
    if (running >= PARALLEL) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else running += 1;
    try {
      await work();
    } finally {
      // Der Platz geht direkt an den Nächsten in der Schlange.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  }

  return async function preview(
    library: Library,
    photo: PhotoRow,
    kind: PreviewKind,
  ): Promise<string> {
    const folder = path.join(ctx.paths.photos, photo.id);
    const target = path.join(folder, `${photoTag(photo)}-${kind}.jpg`);
    if (await fs.stat(target).catch(() => undefined)) return target;
    if (failed.has(target)) throw new NotFoundError();
    const source = await originalPath(library, photo);
    let job = pending.get(target);
    if (!job) {
      job = limited(async () => {
        await fs.mkdir(folder, { recursive: true });
        const partial = `${target}.part`;
        try {
          await renderPhoto(ctx.tools, source, partial, PREVIEW_SIZES[kind]);
          await fs.rename(partial, target);
        } catch (error) {
          failed.add(target);
          await fs.rm(partial, { force: true });
          ctx.log.warn({ err: error }, 'Keine Vorschau für ein Foto');
          throw new NotFoundError();
        }
      }).finally(() => pending.delete(target));
      pending.set(target, job);
    }
    await job;
    return target;
  };
}
