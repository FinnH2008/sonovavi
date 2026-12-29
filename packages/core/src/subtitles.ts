export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

function clock(value: string): number {
  const match = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/.exec(value);
  if (!match) return Number.NaN;
  const [, hours = '0', minutes = '0', seconds = '0', fraction = '0'] = match;
  return (
    Number(hours) * 3_600_000 +
    Number(minutes) * 60_000 +
    Number(seconds) * 1000 +
    Number(fraction.padEnd(3, '0'))
  );
}

function plain(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function parseAss(source: string): Cue[] {
  const cues: Cue[] = [];
  let columns: string[] = [];
  let inEvents = false;
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('[')) inEvents = /^\[events\]/i.test(line);
    else if (inEvents && /^format:/i.test(line)) {
      columns = line
        .slice(line.indexOf(':') + 1)
        .split(',')
        .map((name) => name.trim().toLowerCase());
    } else if (inEvents && /^dialogue:/i.test(line)) {
      const parts = line.slice(line.indexOf(':') + 1).split(',');
      const textAt = Math.max(0, columns.indexOf('text'));
      const text = plain(parts.slice(textAt).join(','));
      const startMs = clock(parts[columns.indexOf('start')] ?? '');
      const endMs = clock(parts[columns.indexOf('end')] ?? '');
      if (text && Number.isFinite(startMs) && Number.isFinite(endMs)) {
        cues.push({ startMs, endMs, text });
      }
    }
  }
  return cues.sort((a, b) => a.startMs - b.startMs);
}

/** Liest SRT, WebVTT und ASS/SSA. */
export function parseSubtitles(source: string): Cue[] {
  const text = source.replace(/^\uFEFF/, '');
  if (/^\[script info\]/im.test(text)) return parseAss(text);
  const cues: Cue[] = [];
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((line) => line.includes('-->'));
    if (at < 0) continue;
    const [from = '', to = ''] = (lines[at] ?? '').split('-->');
    const startMs = clock(from);
    const endMs = clock(to);
    const content = plain(lines.slice(at + 1).join('\n'));
    if (content && Number.isFinite(startMs) && Number.isFinite(endMs)) {
      cues.push({ startMs, endMs, text: content });
    }
  }
  return cues;
}

function stamp(ms: number, separator: '.' | ','): string {
  const value = Math.max(0, Math.round(ms));
  const pad = (n: number, size = 2) => String(n).padStart(size, '0');
  return `${pad(Math.floor(value / 3_600_000))}:${pad(
    Math.floor(value / 60_000) % 60,
  )}:${pad(Math.floor(value / 1000) % 60)}${separator}${pad(value % 1000, 3)}`;
}

export function toVtt(cues: readonly Cue[], offsetMs = 0): string {
  const body = cues
    .filter((cue) => cue.endMs + offsetMs > 0)
    .map(
      (cue) =>
        `${stamp(cue.startMs + offsetMs, '.')} --> ${stamp(
          cue.endMs + offsetMs,
          '.',
        )}\n${cue.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}`,
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

export function toSrt(cues: readonly Cue[]): string {
  return cues
    .map(
      (cue, index) =>
        `${index + 1}\n${stamp(cue.startMs, ',')} --> ${stamp(
          cue.endMs,
          ',',
        )}\n${cue.text}\n`,
    )
    .join('\n');
}
