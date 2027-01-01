/** Ordnerauswahl für Bibliotheken, begrenzt auf die freigegebenen Wurzeln. */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ForbiddenError,
  NotFoundError,
  VIDEO_EXTENSIONS,
  PHOTO_EXTENSIONS,
  type FolderListing,
} from '@sonovavi/core';

const MAX_SUBFOLDERS = 100;
const EPISODE = /s\d{1,2}[ ._-]?e\d{1,3}/i;

/** Außerhalb eines Containers liegt die Sammlung oft im eigenen Verzeichnis. */
function allowedRoots(mediaRoots: readonly string[]): string[] {
  const container =
    existsSync('/.dockerenv') || existsSync('/run/.containerenv');
  return container ? [...mediaRoots] : [...mediaRoots, os.homedir()];
}

async function realRoots(mediaRoots: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    allowedRoots(mediaRoots).map((root) =>
      fs.realpath(root).catch(() => undefined),
    ),
  );
  return [...new Set(found.filter((root) => root !== undefined))];
}

const within = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** Prüft den echten Ort, damit Verknüpfungen nicht hinausführen. */
export async function allowedFolder(
  mediaRoots: readonly string[],
  requested: string,
): Promise<string> {
  const real = await fs.realpath(path.resolve(requested)).catch(() => {
    throw new NotFoundError('Diesen Ordner gibt es nicht.');
  });
  if (!(await realRoots(mediaRoots)).some((root) => within(root, real))) {
    throw new ForbiddenError(
      'Dieser Ordner ist nicht freigegeben. Trage ihn in MEDIA_ROOTS ein.',
    );
  }
  if (!(await fs.stat(real)).isDirectory()) {
    throw new NotFoundError('Das ist kein Ordner.');
  }
  return real;
}

const entriesOf = (folder: string) =>
  fs.readdir(folder, { withFileTypes: true }).catch(() => []);

const isVideo = (name: string) =>
  VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase());

async function inspect(
  folder: string,
): Promise<Pick<FolderListing, 'videoCount' | 'photoCount' | 'suggestedKind'>> {
  const entries = await entriesOf(folder);
  const videos = entries
    .filter((e) => e.isFile() && isVideo(e.name))
    .map((e) => e.name);
  const inner = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .slice(0, MAX_SUBFOLDERS);
  const isPhoto = (name: string) =>
    PHOTO_EXTENSIONS.has(path.extname(name).toLowerCase());
  let photoCount = entries.filter((e) => e.isFile() && isPhoto(e.name)).length;
  for (const directory of inner) {
    const children = await entriesOf(path.join(folder, directory.name));
    photoCount += children.filter((e) => e.isFile() && isPhoto(e.name)).length;
    videos.push(
      ...children
        .filter((e) => e.isFile() && isVideo(e.name))
        .map((e) => e.name),
    );
  }
  const episodes = videos.filter((name) => EPISODE.test(name)).length;
  const home = /video|clip|aufnahme|privat/i.test(path.basename(folder));
  return {
    videoCount: videos.length,
    photoCount,
    // Neben Filmen liegen oft Plakate: Erst viele Bilder ohne Video zählen.
    suggestedKind: (
      videos.length === 0
        ? photoCount > 0
        : /foto|photo|bilder/i.test(path.basename(folder)) &&
          photoCount > videos.length
    )
      ? 'photos'
      : episodes > videos.length / 2 ||
          /serie|show|anime/i.test(path.basename(folder))
        ? 'shows'
        : home
          ? 'videos'
          : 'movies',
  };
}

export async function listFolder(
  mediaRoots: readonly string[],
  requested: string | undefined,
): Promise<FolderListing> {
  const roots = await realRoots(mediaRoots);
  if (!requested) {
    return {
      path: '',
      parent: null,
      folders: roots.map((root) => ({ name: root, path: root })),
      videoCount: 0,
      suggestedKind: 'movies',
    };
  }
  const folder = await allowedFolder(mediaRoots, requested);
  const entries = await entriesOf(folder);
  const parent = path.dirname(folder);
  return {
    path: folder,
    // Über einer Wurzel geht es zurück zur Auswahl.
    parent:
      roots.some((root) => within(root, parent)) && parent !== folder
        ? parent
        : '',
    folders: entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => ({ name: e.name, path: path.join(folder, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    ...(await inspect(folder)),
  };
}
