/** Hochladen: erst in eine versteckte Teildatei, dann ohne Überschreiben benennen. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AppError,
  ConflictError,
  newId,
  SUBTITLE_EXTENSIONS,
  ValidationError,
  VIDEO_EXTENSIONS,
} from '@sonovavi/core';
import { moveFile } from './move.js';
import {
  exists,
  fileError,
  isWritable,
  makeFolders,
  ReadOnlyError,
  removeEmpty,
  safeSegments,
} from './paths.js';

/** So viel bleibt auf dem Datenträger immer frei. */
const RESERVE = 64 * 1024 * 1024;

const tooLarge = () =>
  new AppError(
    'too_large',
    'Dafür ist auf dem Datenträger nicht genug Platz.',
    413,
  );

export async function upload(
  root: string,
  relative: string,
  body: Readable,
  length: number | undefined,
): Promise<string> {
  const segments = safeSegments(relative);
  const extension = path.extname(relative).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(extension) && !SUBTITLE_EXTENSIONS.has(extension)) {
    throw new ValidationError(
      'Hochladen lassen sich nur Videos und Untertitel.',
    );
  }
  const target = path.join(root, ...segments);
  const folder = path.dirname(target);
  if (!(await isWritable(root))) throw new ReadOnlyError();
  const created = await makeFolders(root, folder);
  const part = path.join(folder, `.${newId()}.part`);
  try {
    if (await exists(target)) {
      throw new ConflictError('Dort liegt schon eine Datei mit diesem Namen.');
    }
    const stats = await fs.statfs(folder);
    const free = stats.bavail * stats.bsize - RESERVE;
    if ((length ?? 0) > free) throw tooLarge();
    let received = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        if (received > free) done(tooLarge());
        else done(null, chunk);
      },
    });
    const handle = await fs.open(part, 'wx');
    await pipeline(body, limit, handle.createWriteStream());
    if (length !== undefined && received !== length) {
      throw new ValidationError('Die Datei kam unvollständig an.');
    }
    await moveFile(part, target);
  } catch (error) {
    await fs.unlink(part).catch(() => undefined);
    await removeEmpty(created);
    throw fileError(error);
  }
  return target;
}
