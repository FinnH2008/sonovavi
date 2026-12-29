import type { Chapter, SegmentKind } from '@sonovavi/core';
import type { Store } from '@sonovavi/db';
import { matchSeason } from '@sonovavi/media';

const CHAPTER_KINDS: readonly [SegmentKind, RegExp][] = [
  ['recap', /^(recap|previously|was bisher geschah|rückblick)\b/i],
  ['preview', /^(preview|vorschau|next time|nächstes mal)\b/i],
  ['intro', /^(intro|vorspann|opening|op)\b/i],
  ['outro', /^(abspann|end credits|credits|outro|ending|ed)\b/i],
];

export function chapterSegments(
  chapters: readonly Chapter[],
  durationMs: number,
): { kind: SegmentKind; startMs: number; endMs: number }[] {
  return chapters.flatMap((chapter, i) => {
    const kind = CHAPTER_KINDS.find(([, pattern]) =>
      pattern.test(chapter.title.trim()),
    )?.[0];
    const endMs = chapters[i + 1]?.startMs ?? durationMs;
    return kind && endMs > chapter.startMs
      ? [{ kind, startMs: chapter.startMs, endMs }]
      : [];
  });
}

/** Länge des Stücks am Ende, in dem nach dem Abspannlied gesucht wird. */
export const tailLength = (durationMs: number) =>
  Math.round(Math.min(5 * 60_000, durationMs * 0.25));
export const headLength = (durationMs: number) =>
  Math.round(Math.min(10 * 60_000, durationMs * 0.25));

/** Anfang und Ende teilen sich die eine Spalte: Länge des Anfangs vorweg. */
export function packFingerprints(head: Buffer, tail: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  return Buffer.concat([length, head, tail]);
}

function unpack(data: Buffer): { head: Buffer; tail: Buffer } {
  if (data.length < 4) {
    return { head: Buffer.alloc(0), tail: Buffer.alloc(0) };
  }
  const end = 4 + data.readUInt32LE(0);
  return { head: data.subarray(4, end), tail: data.subarray(end) };
}

/**
 * Vergleicht die Folgen einer Staffel, sobald alle gemessen sind. Liefert
 * falsch, solange noch eine fehlt.
 */
export function matchSeasonSegments(store: Store, seasonId: string): boolean {
  const entries = store.files.seasonFingerprints(seasonId);
  const episodes = new Map<
    string,
    { fileIds: string[]; data: Buffer; durationMs: number }
  >();
  for (const entry of entries) {
    if (!entry.fingerprint) return false;
    const itemId = store.files.get(entry.id)?.itemId;
    if (!itemId) continue;
    // Zwei Kopien derselben Folge wären in allem gleich und würden täuschen.
    const known = episodes.get(itemId);
    if (known) known.fileIds.push(entry.id);
    else {
      episodes.set(itemId, {
        fileIds: [entry.id],
        data: entry.fingerprint,
        durationMs: entry.duration_ms,
      });
    }
  }
  if (episodes.size < 2) return false;
  const list = [...episodes].map(([id, value]) => ({
    id,
    ...value,
    ...unpack(value.data),
  }));
  const intros = matchSeason(
    list.map(({ id, head }) => ({ id, fingerprint: head })),
  );
  const outros = matchSeason(
    list.map(({ id, tail }) => ({ id, fingerprint: tail })),
  );

  for (const episode of list) {
    const { durationMs } = episode;
    const intro = intros.get(episode.id);
    const outro = outros.get(episode.id);
    const offset = durationMs - tailLength(durationMs);
    for (const fileId of episode.fileIds) {
      const chapters = new Set(
        store.files
          .segments(fileId)
          .filter((segment) => segment.source === 'chapters')
          .map((segment) => segment.kind),
      );
      if (intro && !chapters.has('intro')) {
        const start = intro.startMs < 2000 ? 0 : intro.startMs;
        store.files.setSegment(fileId, 'intro', start, intro.endMs, 'audio');
      }
      if (outro && !chapters.has('outro')) {
        const start = offset + outro.startMs;
        let end = Math.min(durationMs, offset + outro.endMs);
        if (durationMs - end < 3000) end = durationMs;
        // Gleiche Musik mitten in der Folge ist kein Abspann.
        if (start > durationMs * 0.6) {
          store.files.setSegment(fileId, 'outro', start, end, 'audio');
        }
      }
    }
  }
  return true;
}
