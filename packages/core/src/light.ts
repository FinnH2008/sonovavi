import { LIGHT_SAMPLES } from './constants.js';

/**
 * Die Lichtspur: die Farbe eines Films über seine ganze Länge, gemessen an
 * den Schlüsselbildern der Datei. Aus denselben Messwerten kommen Helligkeit,
 * Wärme, Schnitttempo, der Beginn des Abspanns und Szenen danach.
 */

export interface LightFrame {
  timeMs: number;
  /** Mittlere Farbe, kräftige Bildteile zählen stärker. */
  r: number;
  g: number;
  b: number;
  /** Mittlere Helligkeit, 0 bis 1. */
  luma: number;
  /** Mittlere Sättigung, 0 bis 1. */
  saturation: number;
  /** Anteil fast schwarzer Bildpunkte, 0 bis 1. */
  dark: number;
  /** Unterschied zum vorherigen Schlüsselbild, 0 bis 1. */
  change: number;
}

export interface LightProfile {
  /** RGB-Bytes, `samples` × 3. */
  colors: Uint8Array;
  samples: number;
  brightness: number;
  /** −1 kühl bis 1 warm. */
  warmth: number;
  saturation: number;
  /** Sichtbare Bildwechsel je Minute. */
  tempo: number;
  /** Verlauf des Tempos in 24 Abschnitten, 0 bis 1. */
  tempoCurve: number[];
  /** Farbton der kräftigsten Stellen in Grad. */
  hue: number;
  /** Merkmalsvektor für „Sieht ähnlich aus“. */
  vector: number[];
  creditsStartMs?: number;
  /** Beginn einer Szene nach dem Abspann. */
  stingerMs?: number;
}

const CUT_THRESHOLD = 0.16;
const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));
const mean = (values: readonly number[]) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
const round = (value: number, digits = 4) => Number(value.toFixed(digits));

export function rgbToHsl(
  r: number,
  g: number,
  b: number,
): [hue: number, saturation: number, lightness: number] {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return [(hue * 60 + 360) % 360, saturation, lightness];
}

export const rgbToHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b]
    .map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`;

/** Rechnet die Spur auf weniger oder mehr Proben um. */
export function resampleColors(
  colors: Uint8Array,
  samples: number,
): Uint8Array {
  const count = colors.length / 3;
  const out = new Uint8Array(samples * 3);
  if (count === 0) return out;
  for (let i = 0; i < samples; i += 1) {
    const from = Math.floor((i * count) / samples);
    const to = Math.max(from + 1, Math.floor(((i + 1) * count) / samples));
    for (let channel = 0; channel < 3; channel += 1) {
      let sum = 0;
      for (let j = from; j < to; j += 1) sum += colors[j * 3 + channel] ?? 0;
      out[i * 3 + channel] = Math.round(sum / (to - from));
    }
  }
  return out;
}

interface Tail {
  creditsStartMs?: number;
  stingerMs?: number;
}

/** Kürzere Rolltitel gehen oft in gestaltete, helle Tafeln über. */
const STINGER_MIN_CREDITS_MS = 75_000;

/**
 * Ein Abspann ist die längste dunkle Strecke im letzten Viertel. Läuft nach
 * einem langen Rolltitel noch mindestens acht Sekunden helles Bild, kommt
 * vermutlich eine Szene nach dem Abspann. Gestaltete, bunte Abspänne erkennt
 * das nicht; dann bleibt die Angabe leer statt falsch.
 */
export function detectCredits(
  frames: readonly LightFrame[],
  durationMs: number,
): Tail {
  const from = durationMs * 0.75;
  const tail = frames.filter((frame) => frame.timeMs >= from);
  if (tail.length < 6) return {};
  const needed = clamp(durationMs * 0.012, 12_000, 60_000);
  const gapAllowed = 6000;

  let best: { start: number; end: number } | undefined;
  let start: number | undefined;
  let lastDark = 0;
  const close = () => {
    if (start === undefined) return;
    if (!best || lastDark - start > best.end - best.start) {
      best = { start, end: lastDark };
    }
    start = undefined;
  };
  for (const frame of tail) {
    if (frame.dark >= 0.78 && frame.luma < 0.17) {
      start ??= frame.timeMs;
      lastDark = frame.timeMs;
    } else if (start !== undefined && frame.timeMs - lastDark > gapAllowed) {
      close();
    }
  }
  close();
  if (!best || best.end - best.start < needed) return {};

  const run = best;
  const rest = durationMs - run.end;
  // Endet die dunkle Strecke weit vor Schluss, war es eine Nachtszene.
  if (rest > Math.max(240_000, durationMs * 0.08)) return {};
  const after = tail.filter((frame) => frame.timeMs > run.end + 500);
  const bright = after.filter((frame) => frame.dark < 0.6 && frame.luma > 0.08);
  const first = bright[0];
  const hasStinger =
    first !== undefined &&
    run.end - run.start >= STINGER_MIN_CREDITS_MS &&
    bright.length >= 2 &&
    durationMs - first.timeMs >= 8000;
  return {
    creditsStartMs: Math.round(run.start),
    ...(hasStinger && { stingerMs: Math.round(first.timeMs) }),
  };
}

export function buildLightProfile(
  frames: readonly LightFrame[],
  durationMs: number,
  samples = LIGHT_SAMPLES,
): LightProfile {
  const colors = new Uint8Array(samples * 3);
  let cursor = 0;
  for (let i = 0; i < samples; i += 1) {
    const from = (i * durationMs) / samples;
    const to = ((i + 1) * durationMs) / samples;
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    while (cursor < frames.length) {
      const frame = frames[cursor];
      if (!frame || frame.timeMs >= to) break;
      if (frame.timeMs >= from) {
        r += frame.r;
        g += frame.g;
        b += frame.b;
        count += 1;
      }
      cursor += 1;
    }
    // Liegt kein Schlüsselbild im Abschnitt, gilt das letzte davor weiter.
    const held = frames[Math.max(0, cursor - 1)];
    colors[i * 3] = Math.round(count ? r / count : (held?.r ?? 0));
    colors[i * 3 + 1] = Math.round(count ? g / count : (held?.g ?? 0));
    colors[i * 3 + 2] = Math.round(count ? b / count : (held?.b ?? 0));
  }

  const tail = detectCredits(frames, durationMs);
  const bodyEnd = tail.creditsStartMs ?? durationMs;
  const body = frames.filter((frame) => frame.timeMs <= bodyEnd);
  const used = body.length > 0 ? body : frames;

  const brightness = mean(used.map((frame) => frame.luma));
  const saturation = mean(used.map((frame) => frame.saturation));
  const warmth = mean(
    used.map((frame) => {
      const total = frame.r + frame.g + frame.b;
      return total > 0 ? ((frame.r - frame.b) / total) * 1.8 : 0;
    }),
  );

  const curve = new Array<number>(24).fill(0);
  let cuts = 0;
  for (const frame of used) {
    if (frame.change < CUT_THRESHOLD) continue;
    cuts += 1;
    const slot = Math.min(23, Math.floor((frame.timeMs / bodyEnd) * 24));
    curve[slot] = (curve[slot] ?? 0) + 1;
  }
  const minutes = Math.max(0.2, bodyEnd / 60_000);
  const tempo = cuts / minutes;
  const slotMinutes = minutes / 24;
  const tempoCurve = curve.map((count) =>
    round(clamp(count / slotMinutes / 30), 3),
  );

  const hues = new Array<number>(8).fill(0);
  let hueX = 0;
  let hueY = 0;
  let weightSum = 0;
  for (const frame of used) {
    const [hue, sat, lightness] = rgbToHsl(frame.r, frame.g, frame.b);
    const weight = sat * (1 - Math.abs(2 * lightness - 1));
    hueX += Math.cos((hue * Math.PI) / 180) * weight;
    hueY += Math.sin((hue * Math.PI) / 180) * weight;
    const bin = Math.floor(hue / 45) % 8;
    hues[bin] = (hues[bin] ?? 0) + weight;
    weightSum += weight;
  }
  const hue = ((Math.atan2(hueY, hueX) * 180) / Math.PI + 360) % 360;

  const quarters = [0, 1, 2, 3].map((quarter) =>
    mean(
      used
        .filter(
          (frame) =>
            Math.min(3, Math.floor((frame.timeMs / bodyEnd) * 4)) === quarter,
        )
        .map((frame) => frame.luma),
    ),
  );

  return {
    colors,
    samples,
    brightness: round(brightness),
    warmth: round(clamp(warmth, -1, 1)),
    saturation: round(saturation),
    tempo: round(tempo, 2),
    tempoCurve,
    hue: round(hue, 1),
    vector: [
      brightness * 2,
      clamp(warmth, -1, 1) * 1.2,
      saturation * 1.4,
      clamp(tempo / 30),
      ...hues.map((value) => (weightSum > 0 ? value / weightSum : 0)),
      ...quarters.map((value) => value * 0.8),
    ].map((value) => round(value)),
    ...tail,
  };
}

/** Ähnlichkeit zweier Lichtspuren von 0 bis 1. */
export function lookSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < length; i += 1) sum += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2;
  return round(1 / (1 + Math.sqrt(sum) * 1.6), 3);
}

export type LightWord =
  | 'dunkel'
  | 'gedämpft'
  | 'hell'
  | 'warm'
  | 'kühl'
  | 'farbig'
  | 'blass'
  | 'ruhig'
  | 'schnell'
  | 'rasant';

/** Drei Worte, die beschreiben, wie ein Film aussieht. */
export function describeLight(
  light: Pick<LightProfile, 'brightness' | 'warmth' | 'saturation' | 'tempo'>,
): LightWord[] {
  const words: LightWord[] = [];
  words.push(
    light.brightness < 0.2
      ? 'dunkel'
      : light.brightness < 0.36
        ? 'gedämpft'
        : 'hell',
  );
  if (light.warmth > 0.09) words.push('warm');
  else if (light.warmth < -0.05) words.push('kühl');
  else words.push(light.saturation > 0.38 ? 'farbig' : 'blass');
  words.push(
    light.tempo < 8 ? 'ruhig' : light.tempo < 18 ? 'schnell' : 'rasant',
  );
  return words;
}
