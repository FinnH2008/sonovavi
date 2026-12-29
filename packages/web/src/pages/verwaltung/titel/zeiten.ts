import type {
  ApiFile,
  ApiSegment,
  ItemDetail,
  SegmentKind,
} from '@sonovavi/core/browser';
import { timecode } from '../../../lib/format.js';

export const PARTS: { kind: SegmentKind; label: string }[] = [
  { kind: 'recap', label: 'Rückblick' },
  { kind: 'intro', label: 'Vorspann' },
  { kind: 'outro', label: 'Abspann' },
  { kind: 'preview', label: 'Vorschau' },
];

export type Times = Record<SegmentKind, { start: string; end: string }>;
/** Je Datei die Zeitangaben, so wie sie in den Feldern stehen. */
export type SegmentForm = Record<string, Times>;

export function segmentsFromItem(item: ItemDetail): SegmentForm {
  return Object.fromEntries(
    item.files.map((file) => [
      file.id,
      Object.fromEntries(
        PARTS.map(({ kind }) => {
          const found = file.segments?.find((entry) => entry.kind === kind);
          return [
            kind,
            found
              ? {
                  start: timecode(found.startMs),
                  end: timecode(found.endMs),
                }
              : { start: '', end: '' },
          ];
        }),
      ) as Times,
    ]),
  );
}

/** „1:02:03“, „2:03“ oder Sekunden; sonst undefined. */
export function parseTime(text: string): number | undefined {
  if (!/^\d+(:[0-5]?\d){0,2}([.,]\d+)?$/.test(text.trim())) return undefined;
  const seconds = text
    .trim()
    .replace(',', '.')
    .split(':')
    .reduce((sum, part) => sum * 60 + Number(part), 0);
  return Math.round(seconds * 1000);
}

/** Prüft eine Fassung; liefert die Liste für den Server oder den Fehler. */
export function toSegments(
  file: ApiFile,
  times: Times,
): {
  segments: Omit<ApiSegment, 'source'>[];
  errors: Partial<Record<SegmentKind, string>>;
} {
  const segments: Omit<ApiSegment, 'source'>[] = [];
  const errors: Partial<Record<SegmentKind, string>> = {};
  for (const { kind } of PARTS) {
    const { start, end } = times[kind];
    if (!start.trim() && !end.trim()) continue;
    const old = file.segments?.find((entry) => entry.kind === kind);
    // Unberührte Felder behalten die genaue Zeit statt der gerundeten.
    const read = (text: string, before: number | undefined) =>
      before !== undefined && text === timecode(before)
        ? before
        : parseTime(text);
    const startMs = read(start, old?.startMs);
    const endMs = read(end, old?.endMs);
    if (startMs === undefined || endMs === undefined)
      errors[kind] = 'Beide Zeiten angeben, etwa 1:30 und 2:45.';
    else if (endMs <= startMs) errors[kind] = 'Das Ende liegt vor dem Anfang.';
    else if (endMs > file.durationMs + 1000)
      errors[kind] = `Die Datei endet bei ${timecode(file.durationMs)}.`;
    else segments.push({ kind, startMs, endMs });
  }
  return { segments, errors };
}
