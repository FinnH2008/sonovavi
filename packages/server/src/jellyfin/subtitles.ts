/** Untertitel in den Formaten, die die Apps laden. */
import fs from 'node:fs/promises';
import {
  NotFoundError,
  toSrt,
  toVtt,
  type MediaStreamInfo,
} from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { codecKey, toTicks } from '@sonovavi/jellyfin';
import { decodeText, readSubtitle, run } from '@sonovavi/media';
import type { AppContext } from '../context.js';

export interface SubtitleFile {
  body: string | Buffer;
  mime: string;
}

const CACHE_SIZE = 40;
const cache = new Map<string, Promise<SubtitleFile>>();

/** Originalspur ohne Umwandlung: ASS behält so Schriften und Positionen. */
async function original(
  ctx: AppContext,
  file: MediaFile,
  stream: MediaStreamInfo,
  format: 'ass' | 'sup',
): Promise<Buffer> {
  if (stream.externalPath) return fs.readFile(stream.externalPath);
  const { stdout } = await run(
    ctx.tools.ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      file.path,
      '-map',
      `0:${stream.index}`,
      '-c:s',
      'copy',
      '-f',
      format,
      'pipe:1',
    ],
    { timeoutMs: 120_000 },
  );
  return stdout;
}

async function build(
  ctx: AppContext,
  file: MediaFile,
  stream: MediaStreamInfo,
  format: string,
): Promise<SubtitleFile> {
  const codec = codecKey(stream.codec);
  if (format === 'sup' && codec === 'pgssub') {
    return {
      body: await original(ctx, file, stream, 'sup'),
      mime: 'application/octet-stream',
    };
  }
  if (stream.isTextSubtitle === false) {
    throw new NotFoundError('Diese Untertitel sind Bilder.');
  }
  if ((format === 'ass' || format === 'ssa') && /^(ass|ssa)$/.test(codec)) {
    const raw = await original(ctx, file, stream, 'ass');
    return { body: decodeText(raw), mime: 'text/x-ssa; charset=utf-8' };
  }
  const cues = await readSubtitle(ctx.tools, file.path, stream);
  switch (format) {
    case 'vtt':
    case 'webvtt':
      return { body: toVtt(cues), mime: 'text/vtt; charset=utf-8' };
    case 'srt':
    case 'subrip':
      return { body: toSrt(cues), mime: 'application/x-subrip; charset=utf-8' };
    case 'js':
      // So erwartet es der Web-Client, der die Zeilen selbst zeichnet.
      return {
        body: JSON.stringify({
          TrackEvents: cues.map((cue, index) => ({
            Id: String(index + 1),
            Text: cue.text,
            StartPositionTicks: toTicks(cue.startMs),
            EndPositionTicks: toTicks(cue.endMs),
          })),
        }),
        mime: 'application/json; charset=utf-8',
      };
    default:
      throw new NotFoundError('Dieses Untertitelformat gibt es nicht.');
  }
}

export function subtitleFile(
  ctx: AppContext,
  file: MediaFile,
  index: number,
  format: string,
): Promise<SubtitleFile> {
  const stream = file.streams.find(
    (entry) => entry.type === 'subtitle' && entry.index === index,
  );
  if (!stream) throw new NotFoundError('Diese Untertitel gibt es nicht.');
  const key = `${file.id}:${file.mtimeMs}:${index}:${format}`;
  const known = cache.get(key);
  if (known) return known;
  const result = build(ctx, file, stream, format);
  cache.set(key, result);
  result.catch(() => cache.delete(key));
  const oldest = cache.keys().next();
  if (cache.size > CACHE_SIZE && !oldest.done) cache.delete(oldest.value);
  return result;
}
