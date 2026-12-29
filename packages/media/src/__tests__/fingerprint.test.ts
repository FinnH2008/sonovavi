import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  audioFingerprint,
  findSharedRegion,
  matchSeason,
  run,
} from '../index.js';

const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
let dir: string;
const fingerprints: { id: string; fingerprint: Buffer }[] = [];

const ffmpeg = (...args: string[]) =>
  run(tools.ffmpeg, ['-v', 'error', '-y', ...args]);

/**
 * Zufällig wirkende, aber wiederholbare Tonfolgen: drei Stimmen, deren Höhe
 * viermal je Sekunde springt. Rauschen taugt nicht, es klingt für den
 * Fingerabdruck immer gleich.
 */
const melody = (seed: number, seconds: number) => {
  const voice = (n: number) =>
    `0.25*sin(2*PI*t*(150+1500*abs(mod(sin(floor(t*4)*${seed * 13 + n * 7}.17)*43758.5,1))))`;
  return `aevalsrc='${[1, 2, 3].map(voice).join('+')}':s=22050:d=${seconds}`;
};

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'finger-'));
  const intro = path.join(dir, 'intro.wav');
  await ffmpeg('-f', 'lavfi', '-i', melody(7, 30), intro);
  // Der Vorspann beginnt in jeder Folge an anderer Stelle.
  for (const [i, before] of [5, 20, 12].entries()) {
    const file = path.join(dir, `e${i}.mkv`);
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      melody(2 + i, before),
      '-i',
      intro,
      '-f',
      'lavfi',
      '-i',
      melody(20 + i, 30),
      '-filter_complex',
      '[0:a][1:a][2:a]concat=n=3:v=0:a=1',
      '-c:a',
      'aac',
      file,
    );
    fingerprints.push({
      id: `e${i}`,
      fingerprint: await audioFingerprint(tools, file, 0, 80_000),
    });
  }
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('Intro-Erkennung', () => {
  it('findet die gemeinsame Strecke zweier Folgen', () => {
    const [a, b] = fingerprints;
    if (!a || !b) throw new Error('Fingerabdrücke fehlen');
    const shared = findSharedRegion(a.fingerprint, b.fingerprint);
    expect(Math.abs((shared?.a.startMs ?? 0) - 5000)).toBeLessThan(3000);
    expect(Math.abs((shared?.b.startMs ?? 0) - 20_000)).toBeLessThan(3000);
    expect(Math.abs((shared?.lengthMs ?? 0) - 30_000)).toBeLessThan(5000);
  });

  it('ordnet jeder Folge ihren Vorspann zu', () => {
    const result = matchSeason(fingerprints);
    for (const [i, before] of [5, 20, 12].entries()) {
      const region = result.get(`e${i}`);
      expect(Math.abs((region?.startMs ?? 0) - before * 1000)).toBeLessThan(
        3000,
      );
      expect(
        Math.abs((region?.endMs ?? 0) - (before + 30) * 1000),
      ).toBeLessThan(3500);
    }
  });

  it('liefert nichts bei leeren oder fremden Daten', () => {
    expect(findSharedRegion(Buffer.alloc(0), Buffer.alloc(0))).toBeUndefined();
    const only = fingerprints[0];
    if (!only) throw new Error('Fingerabdruck fehlt');
    expect(matchSeason([only]).size).toBe(0);
  });
});
