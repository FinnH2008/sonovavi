import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from '@sonovavi/core';

export interface FoundFile {
  path: string;
  /** Ordner unterhalb der Wurzel, von außen nach innen. */
  segments: string[];
  /** Dateiname ohne Endung. */
  stem: string;
  size: number;
  mtimeMs: number;
  /** Untertiteldateien, die zu diesem Video gehören. */
  subtitles: ExternalSubtitle[];
}

export interface ExternalSubtitle {
  path: string;
  /** Teil zwischen Dateistamm und Endung, etwa „de.forced“. */
  suffix: string;
  extension: string;
}

export interface Walk {
  root: string;
  files: FoundFile[];
  /** Falsch, wenn die Wurzel fehlt oder leer ist, etwa bei abgezogenem NAS. */
  available: boolean;
  /** Unlesbare Unterordner: was darin lag, gilt nicht als verschwunden. */
  unreadable: string[];
}

const IGNORED = new Set(['@eadir', '#recycle', 'lost+found', '.nomedia']);
const SUBTITLE_FOLDERS = new Set(['subs', 'subtitles', 'untertitel']);
const SAMPLE_LIMIT = 60 * 1024 * 1024;
const SAMPLE = /(?:^|[\W_])sample(?:$|[\W_])/i;

const within = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
};

interface Listing {
  folders: string[];
  files: { name: string; path: string }[];
}

async function list(folder: string, root: string): Promise<Listing> {
  const listing: Listing = { folders: [], files: [] };
  const entries: Dirent[] = [];
  for await (const entry of await fs.opendir(folder)) entries.push(entry);
  if (entries.some((entry) => entry.name === '.nomedia')) return listing;
  entries.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORED.has(entry.name.toLowerCase())) {
      continue;
    }
    const full = path.join(folder, entry.name);
    let isFolder = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      // Verweise nach draußen könnten beliebige Dateien in die Mediathek holen.
      const target = await fs.realpath(full).catch(() => undefined);
      if (!target || !within(root, target)) continue;
      const stat = await fs.stat(target).catch(() => undefined);
      isFolder = stat?.isDirectory() ?? false;
      isFile = stat?.isFile() ?? false;
    }
    if (isFolder) listing.folders.push(entry.name);
    else if (isFile) listing.files.push({ name: entry.name, path: full });
  }
  return listing;
}

function subtitlesFor(
  stem: string,
  candidates: { name: string; path: string }[],
): ExternalSubtitle[] {
  const found: ExternalSubtitle[] = [];
  for (const candidate of candidates) {
    const extension = path.extname(candidate.name).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(extension)) continue;
    const base = candidate.name.slice(0, -extension.length);
    if (base !== stem && !base.startsWith(`${stem}.`)) continue;
    found.push({
      path: candidate.path,
      suffix: base.slice(stem.length),
      extension,
    });
  }
  return found;
}

export async function walk(
  root: string,
  signal: AbortSignal,
  /** Welche Dateien zählen; Beispielclips gibt es nur unter Videos. */
  extensions: ReadonlySet<string> = VIDEO_EXTENSIONS,
): Promise<Walk> {
  const result: Walk = { root, files: [], available: false, unreadable: [] };
  const real = await fs.realpath(root).catch(() => undefined);
  if (!real) return result;
  const visited = new Set<string>();
  const queue: string[][] = [[]];
  while (queue.length) {
    signal.throwIfAborted();
    const segments = queue.shift() ?? [];
    const folder = path.join(root, ...segments);
    let listing: Listing;
    try {
      const resolved = await fs.realpath(folder);
      // Schützt vor Verweisschleifen.
      if (visited.has(resolved)) continue;
      visited.add(resolved);
      listing = await list(folder, real);
    } catch {
      if (segments.length) result.unreadable.push(folder);
      continue;
    }
    if (!segments.length) {
      result.available = listing.files.length + listing.folders.length > 0;
    }
    const subtitles = [...listing.files];
    for (const name of listing.folders) {
      if (SUBTITLE_FOLDERS.has(name.toLowerCase())) {
        const nested = await list(path.join(folder, name), real).catch(
          () => undefined,
        );
        subtitles.push(...(nested?.files ?? []));
      } else queue.push([...segments, name]);
    }
    for (const file of listing.files) {
      const extension = path.extname(file.name);
      if (!extensions.has(extension.toLowerCase())) continue;
      const stat = await fs.stat(file.path).catch(() => undefined);
      if (!stat) continue;
      const stem = file.name.slice(0, -extension.length);
      const sample =
        extensions === VIDEO_EXTENSIONS &&
        (SAMPLE.test(stem) || segments.at(-1)?.toLowerCase() === 'sample');
      if (sample && stat.size < SAMPLE_LIMIT) continue;
      result.files.push({
        path: file.path,
        segments,
        stem,
        size: stat.size,
        mtimeMs: Math.floor(stat.mtimeMs),
        subtitles: subtitlesFor(stem, subtitles),
      });
    }
  }
  return result;
}
