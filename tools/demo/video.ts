/**
 * Aus Drehbuch wird Datei: Jede Szene ist ein Standbild, das als nahtlose
 * Schleife von zehn Sekunden mit sanfter Kamerafahrt einmal kodiert und dann
 * ohne Neukodieren aneinandergehängt wird. So entstehen Spielfilme in voller
 * Länge in Sekunden, mit einem Schlüsselbild alle zehn Sekunden.
 */
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ffmpeg, type Limit } from './exec.js';
import sharp from 'sharp';

export const LOOP_SECONDS = 10;
export const FRAME_WIDTH = 854;
const FPS = 6;
/** Ein Opus-Paket von 60 ms, gezählt in Abtastwerten bei 48 kHz. */
const OPUS_PACKET = 2880;
/** Rand für die Kamerafahrt, links und rechts je die Hälfte. */
export const PAN = 16;

export interface Scene {
  key: string;
  /** Länge in Schleifen zu zehn Sekunden. */
  loops: number;
  /** Bild in der Breite `FRAME_WIDTH + PAN`. */
  still: () => Promise<Buffer | string> | string;
  monochrome?: boolean;
  fade?: boolean;
  calm?: boolean;
}

export type Codec = 'h264' | 'vp9';

const CODECS: Record<Codec, readonly string[]> = {
  h264: [
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '31',
    '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-threads', '1',
  ],
  vp9: [
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '0',
    '-crf', '44', '-g', '60', '-keyint_min', '60', '-row-mt', '0', '-threads', '1',
  ],
};

export async function renderStill(scene: Scene, target: string): Promise<void> {
  const source = await scene.still();
  let image = sharp(Buffer.from(source));
  if (scene.monochrome) image = image.grayscale();
  await image.png({ compressionLevel: 1 }).toFile(target);
}

export class Encoder {
  private readonly segments = new Map<string, Promise<readonly string[]>>();

  constructor(
    private readonly work: string,
    private readonly codec: Codec,
    private readonly height: number,
    private readonly limit: Limit,
  ) {}

  /** Die Schleifen einer Szene: gewöhnlich eine, bei Blenden zusätzlich die erste. */
  private segment(scene: Scene): Promise<readonly string[]> {
    let found = this.segments.get(scene.key);
    if (!found) {
      found = this.limit(async () => {
        const base = path.join(this.work, `s${this.segments.size}-${scene.key}`);
        const png = `${base}.png`;
        await renderStill(scene, png);
        const loop = `${base}.mkv`;
        await this.encode(png, loop, scene, false);
        if (!scene.fade) return [loop];
        const first = `${base}-ein.mkv`;
        await this.encode(png, first, scene, true);
        return [first, loop];
      });
      this.segments.set(scene.key, found);
    }
    return found;
  }

  private encode(png: string, target: string, scene: Scene, fade: boolean) {
    const offset = scene.calm
      ? String(PAN / 2)
      : `'${PAN / 2}+${PAN / 2}*sin(2*PI*n/${FPS * LOOP_SECONDS})'`;
    const filters = [
      `crop=${FRAME_WIDTH}:${this.height}:x=${offset}:y=0`,
      ...(fade ? ['fade=type=in:start_time=0:duration=1.5'] : []),
      'format=yuv420p',
    ];
    return ffmpeg([
      '-framerate', String(FPS), '-loop', '1', '-i', png,
      '-frames:v', String(FPS * LOOP_SECONDS), '-vf', filters.join(','),
      ...CODECS[this.codec], target,
    ]);
  }

  /** Hängt die Szenen aneinander und legt die Tonspuren in Schleife darunter. */
  async assemble(
    scenes: readonly Scene[],
    audio: readonly { file: string; language: string; title: string }[],
    target: string,
  ): Promise<void> {
    const parts = await Promise.all(
      scenes.map(async (scene) => {
        const [first = '', rest = first] = await this.segment(scene);
        return [first, ...Array<string>(scene.loops - 1).fill(rest)];
      }),
    );
    const extension = path.extname(target);
    const partial = `${target.slice(0, -extension.length)}.teil${extension}`;
    const list = path.join(this.work, `${path.basename(target)}.txt`);
    await writeFile(
      list,
      parts.flat().map((file) => `file '${path.resolve(file).replace(/'/g, "'\\''")}'`).join('\n'),
    );
    const seconds = scenes.reduce((sum, scene) => sum + scene.loops, 0) * LOOP_SECONDS;
    await this.limit(() =>
      ffmpeg([
        '-f', 'concat', '-safe', '0', '-i', list,
        ...audio.flatMap((track) => ['-stream_loop', '-1', '-i', track.file]),
        '-map', '0:v',
        ...audio.flatMap((_, index) => ['-map', `${index + 1}:a`]),
        '-c', 'copy', '-t', String(seconds),
        // An den Nahtstellen der Tonschleife doppeln sich sonst Zeitstempel.
        '-bsf:a', `setts=ts=N*${OPUS_PACKET}`,
        ...audio.flatMap((track, index) => [
          `-metadata:s:a:${index}`, `language=${track.language}`,
          `-metadata:s:a:${index}`, `title=${track.title}`,
          `-disposition:a:${index}`, index === 0 ? 'default' : '0',
        ]),
        partial,
      ]),
    );
    await rm(list);
    await rename(partial, target);
  }
}
