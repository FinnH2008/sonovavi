import { run, type Tools } from './process.js';

/** Dauer eines Chromaprint-Punkts in Sekunden. */
export const POINT_SECONDS = 4096 / 3 / 11_025;

const MAX_BIT_ERRORS = 6;
const MAX_GAP_POINTS = Math.round(3.5 / POINT_SECONDS);

/** Akustischer Fingerabdruck eines Abschnitts, je Punkt vier Bytes. */
export async function audioFingerprint(
  tools: Tools,
  file: string,
  startMs: number,
  lengthMs: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  const { stdout } = await run(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      String(startMs / 1000),
      '-t',
      String(lengthMs / 1000),
      '-i',
      file,
      '-map',
      '0:a:0',
      '-ac',
      '2',
      '-vn',
      '-sn',
      '-dn',
      '-f',
      'chromaprint',
      '-fp_format',
      'raw',
      'pipe:1',
    ],
    { background: true, ...(signal && { signal }) },
  );
  return stdout;
}

const toPoints = (data: Buffer): Uint32Array => {
  const points = new Uint32Array(Math.floor(data.length / 4));
  for (let i = 0; i < points.length; i += 1)
    points[i] = data.readUInt32LE(i * 4);
  return points;
};

function bits(value: number): number {
  let v = value - ((value >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export interface SharedRegion {
  a: { startMs: number; endMs: number };
  b: { startMs: number; endMs: number };
  lengthMs: number;
}

/**
 * Sucht die längste gemeinsame Tonstrecke zweier Folgen. Titelmusik ist in
 * jeder Folge gleich, nur an anderer Stelle.
 */
export function findSharedRegion(
  first: Buffer,
  second: Buffer,
  minSeconds = 15,
  maxSeconds = 130,
): SharedRegion | undefined {
  const a = toPoints(first);
  const b = toPoints(second);
  if (a.length === 0 || b.length === 0) return undefined;

  const positions = new Map<number, number[]>();
  b.forEach((value, index) => {
    const list = positions.get(value);
    if (!list) positions.set(value, [index]);
    // Stille wiederholt sich überall und hilft nicht weiter.
    else if (list.length < 12) list.push(index);
  });
  const votes = new Map<number, number>();
  a.forEach((value, index) => {
    for (const at of positions.get(value) ?? []) {
      const shift = at - index;
      votes.set(shift, (votes.get(shift) ?? 0) + 1);
    }
  });
  const shifts = [...votes.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 12)
    .map(([shift]) => shift);

  let best: { start: number; end: number; shift: number } | undefined;
  for (const shift of shifts) {
    let start = -1;
    let last = -1;
    let hits = 0;
    const settle = () => {
      const length = last - start;
      if (start >= 0 && hits > length * 0.6) {
        if (!best || length > best.end - best.start) {
          best = { start, end: last, shift };
        }
      }
      start = -1;
      hits = 0;
    };
    const from = Math.max(0, -shift);
    const to = Math.min(a.length, b.length - shift);
    for (let i = from; i < to; i += 1) {
      const errors = bits(((a[i] ?? 0) ^ (b[i + shift] ?? 0)) >>> 0);
      if (errors <= MAX_BIT_ERRORS) {
        if (start < 0) start = i;
        last = i;
        hits += 1;
      } else if (start >= 0 && i - last > MAX_GAP_POINTS) settle();
    }
    settle();
  }
  if (!best) return undefined;
  const seconds = (best.end - best.start) * POINT_SECONDS;
  if (seconds < minSeconds || seconds > maxSeconds) return undefined;
  const ms = (points: number) => Math.round(points * POINT_SECONDS * 1000);
  return {
    a: { startMs: ms(best.start), endMs: ms(best.end) },
    b: {
      startMs: ms(best.start + best.shift),
      endMs: ms(best.end + best.shift),
    },
    lengthMs: ms(best.end - best.start),
  };
}

/** Bestimmt je Folge einer Staffel den Vorspann aus den Nachbarfolgen. */
export function matchSeason(
  episodes: readonly { id: string; fingerprint: Buffer }[],
): Map<string, { startMs: number; endMs: number }> {
  const result = new Map<string, { startMs: number; endMs: number }>();
  const keep = (id: string, region: { startMs: number; endMs: number }) => {
    const known = result.get(id);
    if (!known || region.endMs - region.startMs > known.endMs - known.startMs) {
      result.set(id, region);
    }
  };
  for (let i = 0; i < episodes.length; i += 1) {
    const current = episodes[i];
    if (!current) continue;
    for (let j = i + 1; j < Math.min(episodes.length, i + 4); j += 1) {
      const other = episodes[j];
      if (!other) continue;
      const shared = findSharedRegion(current.fingerprint, other.fingerprint);
      if (!shared) continue;
      keep(current.id, shared.a);
      keep(other.id, shared.b);
    }
  }
  return result;
}
