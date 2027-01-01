/** Verschieben, ohne je etwas zu überschreiben, ganz oder gar nicht. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ConflictError } from '@sonovavi/core';
import {
  exists,
  fileError,
  isWritable,
  makeFolders,
  ReadOnlyError,
  removeEmpty,
} from './paths.js';

export interface Move {
  from: string;
  to: string;
}

/** Anderes Dateisystem oder eines ohne harte Verweise: dann wird kopiert. */
const NO_LINK = new Set([
  'EXDEV',
  'EPERM',
  'ENOTSUP',
  'EOPNOTSUPP',
  'ENOSYS',
  'EMLINK',
]);

async function copy(from: string, to: string): Promise<void> {
  const source = await fs.stat(from);
  // „wx“ schlägt fehl, wenn es das Ziel schon gibt.
  const target = await fs.open(to, 'wx');
  try {
    await pipeline(createReadStream(from), target.createWriteStream());
    const written = await fs.stat(to);
    if (written.size !== source.size) {
      throw new ConflictError('Die Kopie ist unvollständig.');
    }
    // Am Änderungsdatum erkennt der Scan die Datei wieder.
    await fs.utimes(to, source.atime, source.mtime);
    await fs.unlink(from);
  } catch (error) {
    await target.close().catch(() => undefined);
    await fs.unlink(to).catch(() => undefined);
    throw error;
  }
}

/** `link` überschreibt nie, ein vorheriges Nachsehen wäre ein Wettlauf. */
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    try {
      await fs.link(from, to);
    } catch (error) {
      if (!NO_LINK.has((error as NodeJS.ErrnoException).code ?? '')) {
        throw error;
      }
      await copy(from, to);
      return;
    }
    await fs.unlink(from).catch(async (error: unknown) => {
      await fs.unlink(to);
      throw error;
    });
  } catch (error) {
    throw fileError(error);
  }
}

export interface Moved {
  /** Macht alles rückgängig, etwa wenn die Datenbank nicht mitspielt. */
  undo(): Promise<void>;
}

/** Verschiebt alle Dateien innerhalb einer Wurzel oder keine. */
export async function moveAll(
  root: string,
  moves: readonly Move[],
): Promise<Moved> {
  for (const move of moves) {
    if (!(await isWritable(path.dirname(move.from)))) throw new ReadOnlyError();
    if (await exists(move.to)) {
      throw new ConflictError(
        `„${path.basename(move.to)}“ gibt es am Ziel schon.`,
      );
    }
  }
  const done: Move[] = [];
  const created: string[] = [];
  const undo = async () => {
    for (const move of [...done].reverse()) {
      await moveFile(move.to, move.from);
    }
    done.length = 0;
    await removeEmpty(created);
  };
  try {
    for (const move of moves) {
      created.push(...(await makeFolders(root, path.dirname(move.to))));
      await moveFile(move.from, move.to);
      done.push(move);
    }
  } catch (error) {
    await undo();
    throw error;
  }
  return { undo };
}
