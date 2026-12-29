import fs from 'node:fs/promises';
import { parseSubtitles, type Cue, type MediaStreamInfo } from '@sonovavi/core';
import { run, type Tools } from './process.js';
import { HDR_TO_SDR, isHdr } from './analyze.js';

/** Ältere Untertitel liegen oft in Windows-1252 vor. */
export function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.toString('utf16le');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

export async function readSubtitle(
  tools: Tools,
  file: string,
  stream: MediaStreamInfo,
  signal?: AbortSignal,
): Promise<Cue[]> {
  if (stream.externalPath) {
    return parseSubtitles(decodeText(await fs.readFile(stream.externalPath)));
  }
  const { stdout } = await run(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      file,
      '-map',
      `0:${stream.index}`,
      '-c:s',
      'srt',
      '-f',
      'srt',
      'pipe:1',
    ],
    { background: true, ...(signal && { signal }) },
  );
  return parseSubtitles(stdout.toString('utf8'));
}

/** Ein einzelnes Bild als JPEG, etwa für Folgen ohne Vorschaubild. */
export async function grabFrame(
  tools: Tools,
  file: string,
  atMs: number,
  target: string,
  video?: MediaStreamInfo,
  width = 1920,
): Promise<void> {
  const tone = video && isHdr(video) ? `,${HDR_TO_SDR}` : '';
  await run(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-y',
      '-ss',
      String(atMs / 1000),
      '-i',
      file,
      '-frames:v',
      '1',
      '-an',
      '-sn',
      '-vf',
      `scale='min(${width},iw*sar)':-2,setsar=1${tone}`,
      '-q:v',
      '3',
      target,
    ],
    { background: true, timeoutMs: 90_000 },
  );
}
