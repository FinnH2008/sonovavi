import { INTRO_SECONDS } from '../../packages/web/src/intro/film.js';

/**
 * Der Klang zum Vorspann, vollständig gerechnet statt aus einer Sammlung:
 * Damit gehört er uns und passt auf das Bild genau.
 */
export const RATE = 48_000;
const LENGTH = Math.ceil((INTRO_SECONDS + 0.9) * RATE);
const IMPACT = 2.46;
const NAME = 2.72;

type Stereo = [Float32Array, Float32Array];
const stereo = (): Stereo => [
  new Float32Array(LENGTH),
  new Float32Array(LENGTH),
];

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2_147_483_648 - 1;
  };
}

/** Ton mit weicher Hüllkurve; `partials` sind [Vielfaches, Lautstärke]. */
function tone(
  out: Stereo,
  options: {
    at: number;
    frequency: number;
    gain: number;
    attack: number;
    decay: number;
    partials: readonly (readonly [number, number])[];
    pan?: number;
    detune?: number;
  },
): void {
  const { at, frequency, gain, attack, decay, partials } = options;
  const pan = options.pan ?? 0;
  const detune = options.detune ?? 0.0012;
  const start = Math.floor(at * RATE);
  for (let i = start; i < LENGTH; i += 1) {
    const t = (i - start) / RATE;
    const envelope =
      Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);
    if (t > attack && envelope < 0.0002) break;
    let left = 0;
    let right = 0;
    for (const [multiple, level] of partials) {
      const fade = level * Math.exp((-t * (multiple - 1) * 0.6) / decay);
      const phase = 2 * Math.PI * frequency * multiple * t;
      left += Math.sin(phase * (1 - detune)) * fade;
      right += Math.sin(phase * (1 + detune) + 0.4) * fade;
    }
    const l = out[0];
    const r = out[1];
    l[i] = (l[i] ?? 0) + left * envelope * gain * (1 - Math.max(0, pan));
    r[i] = (r[i] ?? 0) + right * envelope * gain * (1 + Math.min(0, pan));
  }
}

/** Rauschen durch ein wanderndes Bandfilter: Wind, der an einem vorbeizieht. */
function whoosh(
  out: Stereo,
  from: number,
  to: number,
  gain: (f: number) => number,
  cutoff: (f: number) => number,
): void {
  for (const channel of [0, 1] as const) {
    const next = random(channel === 0 ? 71 : 1337);
    let low = 0;
    let band = 0;
    const begin = Math.floor(from * RATE);
    const end = Math.min(LENGTH, Math.floor(to * RATE));
    const data = out[channel];
    for (let i = begin; i < end; i += 1) {
      const f = (i - begin) / (end - begin);
      const k = 2 * Math.sin((Math.PI * cutoff(f)) / RATE);
      const high = next() - low - 0.62 * band;
      band += k * high;
      low += k * band;
      // Die Seiten wandern leicht gegeneinander, das macht den Raum weit.
      const sway = 1 + 0.35 * Math.sin(f * 9 + channel * Math.PI);
      data[i] = (data[i] ?? 0) + band * gain(f) * sway;
    }
  }
}

/** Einfacher Nachhall aus gegeneinander verstimmten Echos. */
function reverb(input: Stereo, wet: number): Stereo {
  const out = stereo();
  const combs = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116];
  const allpass = [225, 556, 441, 341];
  for (const channel of [0, 1] as const) {
    const source = input[channel];
    const sum = new Float32Array(LENGTH);
    for (const size of combs) {
      const length = Math.round((size + channel * 23) * 1.42);
      const buffer = new Float32Array(length);
      let filter = 0;
      let at = 0;
      for (let i = 0; i < LENGTH; i += 1) {
        const echo = buffer[at] ?? 0;
        filter = echo * 0.68 + filter * 0.32;
        buffer[at] = (source[i] ?? 0) * 0.02 + filter * 0.87;
        at = (at + 1) % length;
        sum[i] = (sum[i] ?? 0) + echo;
      }
    }
    let signal = sum;
    for (const size of allpass) {
      const buffer = new Float32Array(size + channel * 23);
      const result = new Float32Array(LENGTH);
      let at = 0;
      for (let i = 0; i < LENGTH; i += 1) {
        const echo = buffer[at] ?? 0;
        const value = signal[i] ?? 0;
        result[i] = echo - value;
        buffer[at] = value + echo * 0.5;
        at = (at + 1) % buffer.length;
      }
      signal = result;
    }
    const target = out[channel];
    for (let i = 0; i < LENGTH; i += 1)
      target[i] = (source[i] ?? 0) + (signal[i] ?? 0) * wet;
  }
  return out;
}

const BELL = [
  [1, 1],
  [2.01, 0.42],
  [3.02, 0.2],
  [5.4, 0.08],
] as const;
const PAD = [
  [1, 1],
  [2, 0.34],
  [3, 0.12],
  [4, 0.05],
] as const;

export function renderSound(): Buffer {
  const mix = stereo();
  const crackle = random(9);

  // Der Projektor läuft an: Klicken, das schneller wird.
  let click = 0.1;
  let pause = 0.12;
  while (click < 0.72) {
    const start = Math.floor(click * RATE);
    for (let i = 0; i < 520; i += 1) {
      const level = Math.exp(-i / 60) * 0.12;
      mix[0][start + i] = (mix[0][start + i] ?? 0) + crackle() * level;
      mix[1][start + i] = (mix[1][start + i] ?? 0) + crackle() * level;
    }
    click += pause;
    pause *= 0.82;
  }

  // Flug durch die Wände: Wind und eine Welle, die sich aufbaut.
  whoosh(
    mix,
    0.45,
    IMPACT + 0.04,
    (f) => 0.3 * f ** 2.1,
    (f) => 220 + 3400 * f ** 1.7,
  );
  for (let i = 0; i < 22; i += 1) {
    const f = i / 22;
    const scale = [0, 4, 7, 11, 14, 16, 19, 23];
    const step = scale[(i * 3) % scale.length] ?? 0;
    tone(mix, {
      at: 0.62 + 1.75 * f ** 0.82,
      frequency: 293.66 * 2 ** (step / 12) * (i % 4 === 3 ? 2 : 1),
      gain: 0.014 + 0.03 * f,
      attack: 0.004,
      decay: 0.24,
      partials: BELL,
      pan: i % 2 ? 0.55 : -0.55,
    });
  }
  // Tiefe Saite, die auf den Schlag zuläuft.
  for (const frequency of [73.42, 110])
    tone(mix, {
      at: 0.5,
      frequency,
      gain: 0.075,
      attack: 1.8,
      decay: 0.12,
      partials: PAD,
      detune: 0.004,
    });

  // Der Schlag: ein fallender Tiefton und ein offener D-Klang darüber.
  const hit = Math.floor(IMPACT * RATE);
  let phase = 0;
  for (let i = 0; hit + i < LENGTH; i += 1) {
    const t = i / RATE;
    phase += (2 * Math.PI * (38 + 74 * Math.exp(-t / 0.07))) / RATE;
    const value =
      Math.sin(phase) * Math.exp(-t / 0.62) * Math.min(1, t / 0.003) * 0.62;
    mix[0][hit + i] = (mix[0][hit + i] ?? 0) + value;
    mix[1][hit + i] = (mix[1][hit + i] ?? 0) + value;
  }
  whoosh(
    mix,
    IMPACT,
    IMPACT + 0.9,
    (f) => 0.2 * (1 - f) ** 4,
    (f) => 5200 * (1 - f) ** 2 + 180,
  );
  for (const [frequency, gain, pan] of [
    [146.83, 0.13, 0],
    [220, 0.1, -0.3],
    [293.66, 0.08, 0.3],
    [369.99, 0.06, -0.5],
    [493.88, 0.042, 0.5],
  ] as const)
    tone(mix, {
      at: IMPACT + 0.005,
      frequency,
      gain,
      attack: 0.018,
      decay: 1.15,
      partials: PAD,
      pan,
      detune: 0.003,
    });

  // Drei Glocken tragen den Namen: die Erkennungsmelodie.
  for (const [offset, frequency, gain] of [
    [0.06, 880, 0.085],
    [0.24, 1108.73, 0.078],
    [0.46, 1479.98, 0.092],
  ] as const)
    tone(mix, {
      at: NAME + offset,
      frequency,
      gain,
      attack: 0.003,
      decay: 0.85,
      partials: BELL,
      pan: offset - 0.24,
    });

  const wet = reverb(mix, 0.5);
  let peak = 0;
  for (const channel of wet)
    for (const value of channel) peak = Math.max(peak, Math.abs(value));
  const gain = 0.82 / Math.max(peak, 0.001);
  const fade = 0.7 * RATE;
  const pcm = Buffer.alloc(LENGTH * 4);
  for (let i = 0; i < LENGTH; i += 1) {
    const end = Math.min(1, (LENGTH - i) / fade);
    for (const channel of [0, 1] as const) {
      const value = Math.tanh((wet[channel][i] ?? 0) * gain * 1.1) * end;
      pcm.writeInt16LE(Math.round(value * 32_000), i * 4 + channel * 2);
    }
  }
  return pcm;
}
