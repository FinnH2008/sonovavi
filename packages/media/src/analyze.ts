import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildLightProfile,
  TRICKPLAY_COLUMNS,
  TRICKPLAY_ROWS,
  TRICKPLAY_WIDTH,
  type LightFrame,
  type LightProfile,
  type MediaStreamInfo,
} from '@sonovavi/core';
import { displayAspect } from './probe.js';
import { run, type Tools } from './process.js';

const W = 32;
const H = 18;
const FRAME_BYTES = W * H * 3;
/** Obergrenze, damit Dateien aus lauter Schlüsselbildern den Speicher schonen. */
const MAX_FRAMES = 20_000;

export interface TrickplayResult {
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  intervalMs: number;
  bandwidth: number;
}

export interface AnalysisResult {
  light: LightProfile;
  /** Seitenverhältnis ohne schwarze Balken. */
  aspect: number;
  /** Zeitpunkte aller Schlüsselbilder in Millisekunden. */
  keyframes: number[];
  trickplay?: TrickplayResult;
}

export const HDR_TO_SDR =
  'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';

export function isHdr(video: MediaStreamInfo): boolean {
  return (
    video.colorTransfer === 'smpte2084' ||
    video.colorTransfer === 'arib-std-b67'
  );
}

/** Kurze Videos bekommen dichtere Vorschaubilder. */
export function trickplayInterval(durationMs: number): number {
  if (durationMs < 5 * 60_000) return 2000;
  if (durationMs < 40 * 60_000) return 5000;
  return 10_000;
}

/** Zeilen, die fast immer schwarz sind, gehören zu eingebrannten Balken. */
function barRows(frames: Buffer): [top: number, bottom: number] {
  const count = frames.length / FRAME_BYTES;
  const isBar = (row: number) => {
    let lit = 0;
    for (let f = 0; f < count; f += 1) {
      const start = f * FRAME_BYTES + row * W * 3;
      let max = 0;
      for (let i = 0; i < W * 3; i += 1) {
        max = Math.max(max, frames[start + i] ?? 0);
      }
      if (max > 28) lit += 1;
      if (lit > count * 0.02) return false;
    }
    return true;
  };
  let top = 0;
  while (top < H / 3 && isBar(top)) top += 1;
  let bottom = H;
  while (bottom > (H * 2) / 3 && isBar(bottom - 1)) bottom -= 1;
  return [top, bottom];
}

export function measureFrames(
  frames: Buffer,
  times: readonly number[],
): LightFrame[] {
  const count = Math.min(Math.floor(frames.length / FRAME_BYTES), times.length);
  const [top, bottom] = barRows(frames.subarray(0, count * FRAME_BYTES));
  const result: LightFrame[] = [];
  for (let f = 0; f < count; f += 1) {
    const base = f * FRAME_BYTES;
    let r = 0;
    let g = 0;
    let b = 0;
    let weights = 0;
    let luma = 0;
    let saturation = 0;
    let dark = 0;
    let change = 0;
    let pixels = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const at = base + (y * W + x) * 3;
        const red = frames[at] ?? 0;
        const green = frames[at + 1] ?? 0;
        const blue = frames[at + 2] ?? 0;
        const max = Math.max(red, green, blue);
        const sat = max === 0 ? 0 : (max - Math.min(red, green, blue)) / max;
        const y709 = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
        // Das Auge behält Farbflächen im Gedächtnis, nicht das Grau dazwischen.
        const weight = 0.12 + sat * (max / 255) * 1.6;
        r += red * weight;
        g += green * weight;
        b += blue * weight;
        weights += weight;
        luma += y709;
        saturation += sat * Math.min(1, (max / 255) * 2);
        if (y709 < 0.07) dark += 1;
        if (f > 0) {
          const before = at - FRAME_BYTES;
          change +=
            Math.abs(red - (frames[before] ?? 0)) +
            Math.abs(green - (frames[before + 1] ?? 0)) +
            Math.abs(blue - (frames[before + 2] ?? 0));
        }
        pixels += 1;
      }
    }
    result.push({
      timeMs: times[f] ?? 0,
      r: r / weights,
      g: g / weights,
      b: b / weights,
      luma: luma / pixels,
      saturation: saturation / pixels,
      dark: dark / pixels,
      change: change / (pixels * 765),
    });
  }
  return result;
}

/**
 * Liest die Datei einmal durch und dekodiert nur Schlüsselbilder. Daraus
 * entstehen Lichtspur, Vorschaubilder, Zeitmarken und Seitenverhältnis.
 */
export async function analyzeVideo(
  tools: Tools,
  input: {
    file: string;
    durationMs: number;
    video: MediaStreamInfo;
    trickplayDir?: string;
    signal?: AbortSignal;
    onProgress?: (ratio: number) => void;
  },
): Promise<AnalysisResult> {
  const first = await pass(tools, input, true);
  const gap = input.durationMs / Math.max(1, first.times.length);
  // Manche Dateien haben kaum Schlüsselbilder. Dann werden alle Bilder gelesen.
  const { frames, times, crop, trickplay } =
    gap > 20_000 && input.durationMs > 20_000
      ? await pass(tools, input, false)
      : first;

  const aspect = displayAspect(input.video);
  const cropped = crop && crop.w > 0 && crop.h > 0 ? crop.w / crop.h : aspect;
  // Ein durchgehend dunkler Film täuscht zu starke Balken vor.
  const trusted = cropped >= 1 && cropped <= 2.9 ? cropped : aspect;
  return {
    light: buildLightProfile(measureFrames(frames, times), input.durationMs),
    aspect: Number(trusted.toFixed(3)),
    keyframes: first.times,
    ...(trickplay && { trickplay }),
  };
}

async function pass(
  tools: Tools,
  input: Parameters<typeof analyzeVideo>[1],
  keyframesOnly: boolean,
) {
  const { file, durationMs, video, trickplayDir } = input;
  const aspect = displayAspect(video);
  const thumbWidth = TRICKPLAY_WIDTH;
  const thumbHeight = Math.max(2, Math.round(thumbWidth / aspect / 2) * 2);
  const intervalMs = trickplayInterval(durationMs);
  const tone = isHdr(video) ? `,${HDR_TO_SDR}` : '';
  const sampling = keyframesOnly ? '' : 'fps=1/2,';

  // eof_action=pass: Sonst bekommt der Zweig für die Vorschau bei nur einem Bild gar keines, und ffmpeg 8 bricht ab.
  const graph = [
    `[0:${video.index}]${sampling}scale=${thumbWidth}:${thumbHeight}:flags=fast_bilinear,setsar=1${tone},split=2[a][b]`,
    `[a]fps=1000/${intervalMs}:start_time=0:eof_action=pass,cropdetect=limit=24:round=2:reset=0,tile=${TRICKPLAY_COLUMNS}x${TRICKPLAY_ROWS}[tiles]`,
    `[b]scale=${W}:${H}:flags=area,format=rgb24,showinfo=checksum=0[small]`,
  ].join(';');

  if (trickplayDir) {
    await fs.rm(trickplayDir, { recursive: true, force: true });
    await fs.mkdir(trickplayDir, { recursive: true });
  }

  const chunks: Buffer[] = [];
  let size = 0;
  const times: number[] = [];
  let crop: { w: number; h: number } | undefined;
  await run(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'info',
      '-nostats',
      '-threads',
      '2',
      ...(keyframesOnly ? ['-skip_frame', 'nokey'] : []),
      '-i',
      file,
      '-an',
      '-sn',
      '-dn',
      '-filter_complex',
      graph,
      ...(trickplayDir
        ? [
            '-map',
            '[tiles]',
            '-fps_mode',
            'passthrough',
            '-q:v',
            '5',
            '-start_number',
            '0',
            path.join(trickplayDir, '%d.jpg'),
          ]
        : ['-map', '[tiles]', '-f', 'null', '-']),
      '-map',
      '[small]',
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    {
      background: true,
      ...(input.signal && { signal: input.signal }),
      onStdout: (stream) =>
        stream.on('data', (chunk: Buffer) => {
          if (size < MAX_FRAMES * FRAME_BYTES) chunks.push(chunk);
          size += chunk.length;
        }),
      onStderrLine: (line) => {
        const time = /showinfo.*pts_time:\s*(-?[\d.]+)/.exec(line)?.[1];
        if (time !== undefined) {
          const ms = Math.max(0, Math.round(Number(time) * 1000));
          times.push(ms);
          if (times.length % 25 === 0) input.onProgress?.(ms / durationMs);
          return;
        }
        const found = /crop=(\d+):(\d+):\d+:\d+/.exec(line);
        if (found) crop = { w: Number(found[1]), h: Number(found[2]) };
      },
    },
  );

  let trickplay: TrickplayResult | undefined;
  if (trickplayDir) {
    const files = await fs.readdir(trickplayDir);
    let largest = 0;
    for (const name of files) {
      const { size: bytes } = await fs.stat(path.join(trickplayDir, name));
      largest = Math.max(largest, bytes);
    }
    const perTile = TRICKPLAY_COLUMNS * TRICKPLAY_ROWS;
    if (files.length > 0) {
      trickplay = {
        width: thumbWidth,
        height: thumbHeight,
        columns: TRICKPLAY_COLUMNS,
        rows: TRICKPLAY_ROWS,
        count: Math.min(
          Math.max(1, Math.ceil(durationMs / intervalMs)),
          files.length * perTile,
        ),
        intervalMs,
        bandwidth: Math.ceil((largest * 8) / ((perTile * intervalMs) / 1000)),
      };
    }
  }
  return { frames: Buffer.concat(chunks), times, crop, trickplay };
}
