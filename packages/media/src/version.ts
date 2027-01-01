/** ffmpeg-Argumente für eine vorab umgewandelte Fassung (MP4). */
import path from 'node:path';
import type { MediaStreamInfo } from '@sonovavi/core';
import {
  audioArgs,
  videoChain,
  videoEncoderArgs,
  type EncoderChoice,
  type VideoEncoding,
} from './transcode.js';

export const VERSION_AUDIO_BITRATE = 192_000;

export interface VersionArgsInput {
  input: string;
  output: string;
  video: MediaStreamInfo;
  /** In dieser Reihenfolge; alle werden zu Stereo-AAC. */
  audio: readonly MediaStreamInfo[];
  maxHeight: number;
  videoBitrate: number;
  tonemap: boolean;
  encoder: EncoderChoice;
  /** So viele Prozessorkerne darf der Lauf nehmen. */
  threads: number;
}

export function buildVersionArgs(input: VersionArgsInput): string[] {
  const video: VideoEncoding = {
    mode: 'encode',
    stream: input.video,
    codec: 'h264',
    maxHeight: input.maxHeight,
    bitrate: input.videoBitrate,
    ...(input.tonemap && { tonemap: true }),
  };
  const chain = videoChain(input, video, 0);
  // `audioArgs` meint eine Spur; hier braucht jede ihre eigene Angabe.
  const audio = input.audio.flatMap((stream, index) =>
    audioArgs({
      mode: 'encode',
      stream,
      codec: 'aac',
      channels: 2,
      bitrate: VERSION_AUDIO_BITRATE,
    }).map((arg, position) =>
      position % 2 === 0
        ? `${arg === '-af' ? '-filter:a' : arg.replace(/(:a)?$/, ':a')}:${index}`
        : arg,
    ),
  );
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-nostats',
    '-y',
    ...input.encoder.inputArgs,
    '-i',
    path.resolve(input.input),
    ...chain.args,
    '-map',
    chain.map,
    ...input.audio.flatMap((stream) => ['-map', `0:${stream.index}`]),
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    ...videoEncoderArgs(input, video),
    '-fps_mode',
    'passthrough',
    ...audio,
    '-threads',
    String(input.threads),
    '-max_muxing_queue_size',
    '2048',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-f',
    'mp4',
    input.output,
  ];
}
