/**
 * Leiser Klangteppich und Vorspann-Motive, selbst berechnet: So ist jede Folge
 * hörbar anders, ihr Vorspann aber auf die Probe genau gleich.
 */
import { rm, writeFile } from 'node:fs/promises';
import { ffmpeg } from './exec.js';
import { randomFrom } from './paint.js';

const RATE = 16_000;
const TAU = Math.PI * 2;
const SCALE_MINOR = [0, 3, 5, 7, 10, 12, 15];
const SCALE_MAJOR = [0, 2, 4, 7, 9, 12, 16];

export interface Mood {
  major: boolean;
  /** Grundton in Hertz. */
  root: number;
  /** Anteil von Rauschen, etwa Wind oder Regen. */
  air: number;
}

export function moodFor(genres: readonly string[], seed: string): Mood {
  const random = randomFrom(`klang:${seed}`);
  const bright = genres.some((genre) =>
    ['Komödie', 'Familie', 'Animation', 'Liebesfilm', 'Musik'].includes(genre),
  );
  return {
    major: bright,
    root: (bright ? 147 : 82) * 2 ** (Math.floor(random() * 7) / 12),
    air: bright ? 0.012 : 0.03,
  };
}

function bed(seed: string, seconds: number, mood: Mood): Int16Array {
  const random = randomFrom(seed);
  const scale = mood.major ? SCALE_MAJOR : SCALE_MINOR;
  const samples = new Int16Array(Math.round(seconds * RATE));
  let noise = 0;
  let start = 0;
  while (start < samples.length) {
    const length = Math.min(
      samples.length - start,
      Math.round((4 + random() * 7) * RATE),
    );
    const tones = [0, 1, 2].map((voice) => {
      const step = scale[Math.floor(random() * scale.length)] ?? 0;
      return (TAU * mood.root * 2 ** (step / 12) * (voice === 2 ? 2 : 1)) / RATE;
    });
    const loudness = 0.45 + random() * 0.55;
    const [a = 0, b = 0, c = 0] = tones;
    for (let index = 0; index < length; index++) {
      const swell = Math.sin((Math.PI * index) / length) * loudness;
      noise += ((Math.random() * 2 - 1) - noise) * 0.04;
      const pad =
        Math.sin(a * index) + 0.7 * Math.sin(b * index) + 0.35 * Math.sin(c * index);
      samples[start + index] = (pad * 0.035 * swell + noise * mood.air) * 32767;
    }
    start += length;
  }
  return samples;
}

/** 20 Sekunden: das Motiv viermal, beim dritten Mal eine Oktave höher. */
function theme(motif: readonly number[]): Int16Array {
  const note = RATE / 2;
  const samples = new Int16Array(20 * RATE);
  for (let index = 0; index < samples.length; index++) {
    const position = Math.floor(index / note);
    const round = Math.floor(position / motif.length);
    const frequency = (motif[position % motif.length] ?? 220) * (round === 2 ? 2 : 1);
    const t = (index % note) / RATE;
    const envelope = Math.min(1, t * 80) * Math.exp(-t * 4);
    const bass = Math.sin((TAU * (motif[0] ?? 220) * index) / RATE / 2) * 0.05;
    const bell =
      Math.sin(TAU * frequency * t) + 0.4 * Math.sin(TAU * frequency * 2 * t);
    samples[index] = (bell * envelope * 0.16 + bass) * 32767;
  }
  return samples;
}

async function encode(parts: readonly Int16Array[], target: string): Promise<void> {
  const raw = `${target}.pcm`;
  await writeFile(
    raw,
    Buffer.concat(parts.map((part) => Buffer.from(part.buffer))),
  );
  await ffmpeg([
    '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', raw,
    '-c:a', 'libopus', '-b:a', '12k', '-frame_duration', '60',
    '-compression_level', '2', target,
  ]);
  await rm(raw);
}

export function writeBed(
  target: string,
  seed: string,
  seconds: number,
  mood: Mood,
): Promise<void> {
  return encode([bed(seed, seconds, mood)], target);
}

export function writeEpisodeAudio(
  target: string,
  motif: readonly number[],
  seed: string,
  seconds: number,
  mood: Mood,
): Promise<void> {
  return encode([theme(motif), bed(seed, seconds - 20, mood)], target);
}
