/** Senderlisten (M3U, HDHomeRun) und Programm (XMLTV) lesen. */
import type { ChannelInput } from '@sonovavi/db';

export const MAX_CHANNELS = 20_000;
export const MAX_PROGRAMS = 200_000;
/** Längere Einträge sind kaputt oder böswillig. */
const MAX_BLOCK = 20_000;

/** Nur Netzadressen: Dateien und Sonderprotokolle kommen nie bis zu ffmpeg. */
export function webUrl(value: string | undefined): string | undefined {
  if (!value || value.length > 4000) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

const clip = (value: string | undefined, length: number): string | null =>
  value?.trim().slice(0, length) || null;

export interface ParsedChannel extends ChannelInput {
  /** Woran das Programm den Sender erkennt. */
  guideIds: string[];
}

export interface Playlist {
  channels: ParsedChannel[];
  guideUrl?: string;
}

const attributes = (text: string): Map<string, string> =>
  new Map(
    [...text.matchAll(/([\w-]+)="([^"]*)"/g)].map((match) => [
      (match[1] ?? '').toLowerCase(),
      match[2] ?? '',
    ]),
  );

/** Der Name steht nach dem ersten Komma außerhalb von Anführungszeichen. */
function splitInfo(line: string): [string, string] {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ',' && !quoted) {
      return [line.slice(0, i), line.slice(i + 1)];
    }
  }
  return [line, ''];
}

export function parseM3u(text: string): Playlist {
  const channels: ParsedChannel[] = [];
  let guideUrl: string | undefined;
  let info: [Map<string, string>, string] | undefined;
  for (const raw of text.split('\n')) {
    const line = raw.trim().slice(0, MAX_BLOCK);
    if (line.startsWith('#EXTM3U')) {
      const head = attributes(line);
      guideUrl = webUrl(
        (head.get('url-tvg') ?? head.get('x-tvg-url'))?.split(',')[0],
      );
    } else if (line.startsWith('#EXTINF:')) {
      const [left, name] = splitInfo(line);
      info = [attributes(left), name.trim()];
    } else if (line && !line.startsWith('#')) {
      const url = webUrl(line);
      if (url && info) {
        const [attr, title] = info;
        const name = clip(title || attr.get('tvg-name'), 200) ?? url;
        const id = clip(attr.get('tvg-id'), 200);
        channels.push({
          key: id ? `${id}|${name}` : name,
          name,
          number: clip(attr.get('tvg-chno'), 12),
          logo: webUrl(attr.get('tvg-logo')) ?? null,
          group_name: clip(attr.get('group-title'), 100),
          url,
          guideIds: [id, attr.get('tvg-name'), name].filter(
            (entry): entry is string => Boolean(entry),
          ),
        });
        if (channels.length >= MAX_CHANNELS) break;
      }
      info = undefined;
    }
  }
  return { channels, ...(guideUrl && { guideUrl }) };
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string'
    ? value
    : typeof value === 'number'
      ? String(value)
      : undefined;

/** `lineup.json` eines HDHomeRun. Verschlüsselte Sender lassen sich nicht zeigen. */
export function parseLineup(data: unknown): ParsedChannel[] {
  if (!Array.isArray(data)) return [];
  return data.slice(0, MAX_CHANNELS).flatMap((entry: unknown) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const url = webUrl(text(row.URL));
    const name = clip(text(row.GuideName), 200);
    const number = clip(text(row.GuideNumber), 12);
    if (!url || !name || row.DRM === 1) return [];
    return [
      {
        key: number ?? name,
        name,
        number,
        logo: null,
        group_name: null,
        url,
        guideIds: [name, ...(number ? [number] : [])],
      },
    ];
  });
}

// XMLTV ------------------------------------------------------------------------
export interface GuideEntry {
  channel: string;
  startMs: number;
  endMs: number;
  title: string;
  subtitle: string | null;
  description: string | null;
}

export interface Guide {
  /** Kennung → Anzeigenamen. */
  channels: Map<string, string[]>;
  programs: GuideEntry[];
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Nur die fünf festen und die Zahlenzeichen. Eigene Entitäten aus einem DOCTYPE
 * bleiben stehen: Es gibt weder Nachladen noch Aufblähen.
 */
const decode = (value: string): string =>
  value.replace(
    /&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi,
    (whole, name: string) => {
      if (!name.startsWith('#')) return NAMED[name.toLowerCase()] ?? whole;
      const code =
        name[1] === 'x' || name[1] === 'X'
          ? Number.parseInt(name.slice(2), 16)
          : Number(name.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );

/** Alle `<tag …>…</tag>` der obersten Art, ohne rückverfolgende Muster. */
function* blocks(
  xml: string,
  tag: string,
): Generator<[head: string, body: string]> {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let from = 0;
  for (;;) {
    const start = xml.indexOf(open, from);
    if (start < 0) return;
    from = start + open.length;
    if (!/[\s>/]/.test(xml[from] ?? '')) continue;
    const headEnd = xml.indexOf('>', from);
    if (headEnd < 0) return;
    const head = xml.slice(from, headEnd);
    if (head.endsWith('/')) {
      yield [head, ''];
      continue;
    }
    const end = xml.indexOf(close, headEnd);
    if (end < 0) return;
    from = end + close.length;
    if (end - start <= MAX_BLOCK) yield [head, xml.slice(headEnd + 1, end)];
  }
}

function content(
  body: string,
  tag: string,
  length: number,
): string | undefined {
  for (const [, inner] of blocks(body, tag)) {
    const trimmed = inner.trim();
    const value = trimmed.startsWith('<![CDATA[')
      ? trimmed.slice(9, trimmed.indexOf(']]>'))
      : decode(trimmed);
    return value.trim().slice(0, length) || undefined;
  }
  return undefined;
}

const attribute = (head: string, name: string): string | undefined => {
  const match = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*')`).exec(head);
  return match?.[1] && decode(match[1].slice(1, -1));
};

/** `20270101203000 +0100`; ohne Angabe gilt UTC. */
export function xmltvTime(value: string | undefined): number | undefined {
  const match =
    /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*(?:([+-])(\d\d)(\d\d))?/.exec(
      value ?? '',
    );
  if (!match) return undefined;
  const [, y, mo, d, h, mi, s = '0', sign, oh = '0', om = '0'] = match;
  const offset = (Number(oh) * 60 + Number(om)) * (sign === '-' ? -1 : 1);
  return (
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(s),
    ) -
    offset * 60_000
  );
}

/** Liest nur, was in den Zeitraum ragt. */
export function parseXmltv(xml: string, fromMs: number, toMs: number): Guide {
  const channels = new Map<string, string[]>();
  for (const [head, body] of blocks(xml, 'channel')) {
    const id = attribute(head, 'id');
    if (!id || channels.size >= MAX_CHANNELS) continue;
    const names = [...blocks(body, 'display-name')]
      .slice(0, 8)
      .map(([, inner]) => decode(inner.trim()).slice(0, 200));
    channels.set(id, names);
  }
  const programs: GuideEntry[] = [];
  for (const [head, body] of blocks(xml, 'programme')) {
    const channel = attribute(head, 'channel');
    const startMs = xmltvTime(attribute(head, 'start'));
    const endMs = xmltvTime(attribute(head, 'stop'));
    const title = content(body, 'title', 200);
    if (!channel || !title || startMs === undefined || endMs === undefined) {
      continue;
    }
    if (endMs <= startMs || endMs <= fromMs || startMs >= toMs) continue;
    programs.push({
      channel,
      startMs,
      endMs,
      title,
      subtitle: content(body, 'sub-title', 200) ?? null,
      description: content(body, 'desc', 2000) ?? null,
    });
    if (programs.length >= MAX_PROGRAMS) break;
  }
  return { channels, programs };
}
