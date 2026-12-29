import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeVideo, probeFile, run, trickplayInterval } from '../index.js';

const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
let dir: string;

/** Rot, Grün, Blau je 10 s, mit schwarzen Balken (2,35:1 in 16:9). */
async function colorClip(file: string, gop: number) {
  const parts = ['red', 'green', 'blue'].flatMap((color) => [
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=320x136:r=25:d=10,pad=320:180:0:22:black`,
  ]);
  await run(tools.ffmpeg, [
    '-v',
    'error',
    '-y',
    ...parts,
    '-filter_complex',
    '[0:v][1:v][2:v]concat=n=3:v=1:a=0',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(gop),
    '-sc_threshold',
    '0',
    file,
  ]);
}

async function analyze(file: string, trickplayDir?: string) {
  const probe = await probeFile(tools, file);
  const video = probe.streams.find((stream) => stream.type === 'video');
  if (!video) throw new Error('kein Video');
  return analyzeVideo(tools, {
    file,
    durationMs: probe.durationMs,
    video,
    ...(trickplayDir && { trickplayDir }),
  });
}

const at = (colors: Uint8Array, samples: number, ratio: number) => {
  const i = Math.floor(samples * ratio) * 3;
  return [colors[i] ?? 0, colors[i + 1] ?? 0, colors[i + 2] ?? 0] as const;
};

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'analyze-'));
  await colorClip(path.join(dir, 'clip.mp4'), 50);
  await colorClip(path.join(dir, 'sparse.mp4'), 10_000);
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('analyzeVideo', () => {
  it('misst Farben, Balken, Schlüsselbilder und Vorschaubilder', async () => {
    const trickplayDir = path.join(dir, 'tiles');
    const result = await analyze(path.join(dir, 'clip.mp4'), trickplayDir);

    const { colors, samples } = result.light;
    const [r1, g1, b1] = at(colors, samples, 0.1);
    expect(r1).toBeGreaterThan(200);
    expect(g1 + b1).toBeLessThan(60);
    const [r2, g2] = at(colors, samples, 0.5);
    expect(g2).toBeGreaterThan(90);
    expect(r2).toBeLessThan(40);
    const [r3, , b3] = at(colors, samples, 0.9);
    expect(b3).toBeGreaterThan(200);
    expect(r3).toBeLessThan(40);

    expect(result.aspect).toBeGreaterThan(2.2);
    expect(result.aspect).toBeLessThan(2.5);
    expect(result.keyframes).toEqual(
      Array.from({ length: 15 }, (_, i) => i * 2000),
    );

    expect(result.trickplay).toMatchObject({
      intervalMs: trickplayInterval(30_000),
      count: 15,
      columns: 10,
      rows: 10,
      width: 320,
    });
    expect(await fs.readdir(trickplayDir)).toEqual(['0.jpg']);
  });

  it('liest bei fast keinen Schlüsselbildern alle Bilder', async () => {
    const result = await analyze(path.join(dir, 'sparse.mp4'));
    expect(result.keyframes).toEqual([0]);
    const { colors, samples } = result.light;
    expect(at(colors, samples, 0.5)[1]).toBeGreaterThan(90);
    expect(at(colors, samples, 0.9)[2]).toBeGreaterThan(200);
  });
});
