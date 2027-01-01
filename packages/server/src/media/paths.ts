/**
 * Jeder Zugriff auf Mediendateien läuft hier durch: nur innerhalb eines
 * Bibliotheksordners, keine Verweise nach draußen, keine versteckten Namen.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '@sonovavi/core';

export const TRASH_FOLDER = '.sonovavi-papierkorb';

const IGNORED = new Set(['@eadir', '#recycle', 'lost+found']);
const CONTROL = /\p{Cc}/u;

export class ReadOnlyError extends AppError {
  constructor() {
    super(
      'readonly',
      'Der Ordner ist nur lesend eingehängt oder nicht beschreibbar. Es wurde nichts geändert.',
      409,
    );
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Fehler des Dateisystems als verständliche Meldung. */
export function fileError(error: unknown): unknown {
  switch (codeOf(error)) {
    case 'EROFS':
    case 'EACCES':
    case 'EPERM':
      return new ReadOnlyError();
    case 'ENOSPC':
      return new ConflictError('Auf dem Datenträger ist nicht genug Platz.');
    case 'ENAMETOOLONG':
      return new ValidationError('Der Name ist zu lang.');
    case 'EEXIST':
      return new ConflictError('Dort liegt schon eine Datei mit diesem Namen.');
    case 'ENOENT':
      return new ConflictError('Die Datei ist nicht mehr da.');
    default:
      return error;
  }
}

export function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Zerlegt einen relativen Pfad und weist alles Verdächtige zurück. */
export function safeSegments(relative: string): string[] {
  const segments = relative.split('/');
  const bad = segments.some(
    (name) =>
      !name ||
      name.startsWith('.') ||
      name.includes('\\') ||
      CONTROL.test(name) ||
      IGNORED.has(name.toLowerCase()) ||
      Buffer.byteLength(name) > 255,
  );
  if (bad) throw new ValidationError('Dieser Pfad ist nicht erlaubt.');
  return segments;
}

const outside = () =>
  new ForbiddenError('Diese Datei liegt außerhalb der Bibliotheksordner.');

export interface Located {
  /** Bibliotheksordner, wie er eingetragen ist. */
  root: string;
  /** Ordner unterhalb der Wurzel und Dateiname. */
  segments: string[];
}

/** Ordnet einen Pfad seinem Bibliotheksordner zu, rein nach dem Namen. */
export function within(roots: readonly string[], file: string): Located {
  const root = roots.find((entry) => inside(entry, file));
  if (!root || path.resolve(file) !== file) throw outside();
  const relative = path.relative(root, file).split(path.sep).join('/');
  return { root, segments: safeSegments(relative) };
}

/** Wie `within`, prüft aber zusätzlich den echten Ort auf der Platte. */
export async function locate(
  roots: readonly string[],
  file: string,
): Promise<Located> {
  const found = within(roots, file);
  try {
    const [root, folder, stat] = await Promise.all([
      fs.realpath(found.root),
      fs.realpath(path.dirname(file)),
      fs.lstat(file),
    ]);
    if (folder !== root) {
      if (!inside(root, folder)) throw outside();
      safeSegments(path.relative(root, folder).split(path.sep).join('/'));
    }
    if (!stat.isFile()) {
      throw new ForbiddenError('Verknüpfungen werden nicht verändert.');
    }
  } catch (error) {
    throw fileError(error);
  }
  return found;
}

/**
 * Legt die Ordner unterhalb der Wurzel an, Stufe für Stufe, damit kein Verweis
 * hinausführt. Liefert die neu angelegten, um sie zurücknehmen zu können.
 */
export async function makeFolders(
  root: string,
  folder: string,
): Promise<string[]> {
  if (folder === root) return [];
  if (!inside(root, folder)) throw outside();
  const created: string[] = [];
  try {
    const real = await fs.realpath(root);
    let current = root;
    for (const name of path.relative(root, folder).split(path.sep)) {
      current = path.join(current, name);
      try {
        await fs.mkdir(current);
        created.push(current);
      } catch (error) {
        if (codeOf(error) !== 'EEXIST') throw error;
        const target = await fs.realpath(current);
        if (!inside(real, target)) throw outside();
        if (!(await fs.stat(target)).isDirectory()) {
          throw new ConflictError(`„${name}“ ist kein Ordner.`);
        }
      }
    }
  } catch (error) {
    await removeEmpty(created);
    throw fileError(error);
  }
  return created;
}

/** `rmdir` entfernt nur Leeres; von innen nach außen. */
export async function removeEmpty(folders: readonly string[]): Promise<void> {
  for (const folder of [...folders].reverse()) {
    await fs.rmdir(folder).catch(() => undefined);
  }
}

export const isWritable = (folder: string): Promise<boolean> =>
  fs.access(folder, fs.constants.W_OK).then(
    () => true,
    () => false,
  );

export const exists = (target: string): Promise<boolean> =>
  fs.lstat(target).then(
    () => true,
    () => false,
  );
