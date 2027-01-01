/** Untertitel, NFO und Bilder, die denselben Namen tragen wie ihr Video. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from '@sonovavi/core';

const IMAGES = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tbn']);
const ART =
  /^-(?:poster|fanart|backdrop|thumb|banner|logo|clearlogo|clearart|disc|landscape)\d*$/i;
const SUBTITLE_FOLDERS = new Set(['subs', 'subtitles', 'untertitel']);

export interface Sidecar {
  path: string;
  /** Unterordner wie „Subs“, sonst leer. */
  folder: string;
  /** Alles nach dem Namen des Videos, etwa „.de.srt“. */
  rest: string;
}

const stemOf = (name: string) => name.slice(0, -path.extname(name).length);

export async function sidecarsOf(video: string): Promise<Sidecar[]> {
  const directory = path.dirname(video);
  const stem = stemOf(path.basename(video));
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const others = entries
    .filter(
      (entry) =>
        entry.name !== path.basename(video) &&
        VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
    )
    .map((entry) => stemOf(entry.name));
  // Zwei Videos mit demselben Namen teilen sich die Begleiter: liegen lassen.
  if (others.includes(stem)) return [];

  const found: Sidecar[] = [];
  const collect = (folder: string, name: string) => {
    const extension = path.extname(name).toLowerCase();
    const isImage = IMAGES.has(extension);
    if (!isImage && extension !== '.nfo' && !SUBTITLE_EXTENSIONS.has(extension))
      return;
    if (!name.startsWith(stem)) return;
    const base = stemOf(name);
    const tail = base.slice(stem.length);
    if (tail && !tail.startsWith('.') && !(isImage && ART.test(tail))) return;
    // „Film.Extended.srt“ gehört zu „Film.Extended.mkv“, nicht zu „Film.mkv“.
    const theirs = others.some(
      (other) =>
        other.length > stem.length &&
        (base === other ||
          base.startsWith(`${other}.`) ||
          base.startsWith(`${other}-`)),
    );
    if (theirs) return;
    found.push({
      path: path.join(directory, folder, name),
      folder,
      rest: name.slice(stem.length),
    });
  };

  for (const entry of entries) {
    if (entry.isFile()) collect('', entry.name);
    else if (
      entry.isDirectory() &&
      SUBTITLE_FOLDERS.has(entry.name.toLowerCase())
    ) {
      const nested = await fs.readdir(path.join(directory, entry.name), {
        withFileTypes: true,
      });
      for (const file of nested) {
        if (file.isFile()) collect(entry.name, file.name);
      }
    }
  }
  return found;
}
