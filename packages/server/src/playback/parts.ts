/** Filme in mehreren Teilen: eine Zeitleiste über cd1, cd2, … */
import type { MediaFile } from '@sonovavi/db';
import { versionKey } from '../scan/probe.js';

export interface Part {
  file: MediaFile;
  offsetMs: number;
}

export interface Timeline {
  parts: Part[];
  durationMs: number;
}

/**
 * Die Zeitleiste der Fassung, zu der `file` gehört. Ohne weitere Teile oder
 * solange eine Länge unbekannt ist, gibt es keine.
 */
export function timelineOf(
  files: readonly MediaFile[],
  file: MediaFile,
): Timeline | undefined {
  if (!file.part) return undefined;
  const key = versionKey(file);
  const group = files
    .filter((entry) => versionKey(entry) === key)
    .sort((a, b) => (a.part ?? 0) - (b.part ?? 0));
  if (group.length < 2 || group.some((entry) => entry.durationMs <= 0)) {
    return undefined;
  }
  let offsetMs = 0;
  const parts = group.map((entry) => {
    const part = { file: entry, offsetMs };
    offsetMs += entry.durationMs;
    return part;
  });
  return { parts, durationMs: offsetMs };
}

/** Der Teil, in dem diese Stelle liegt; an der Naht schon der nächste. */
export function partAt(timeline: Timeline, ms: number): Part {
  return timeline.parts.findLast((part) => part.offsetMs <= ms) as Part;
}
