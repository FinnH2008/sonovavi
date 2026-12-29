import path from 'node:path';
import type { MediaSourceInfo } from '@jellyfin/sdk/lib/generated-client/models';
import { stableId } from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { jellyfinContainer, toTicks } from './common.js';
import type { DefaultTracks } from './tracks.js';
import { toMediaStream, type SubtitleDelivery } from './streams.js';

export function sourceTag(file: MediaFile): string {
  return stableId(file.id, String(file.size), String(file.mtimeMs));
}

export function sourceName(file: MediaFile): string {
  const quality = file.quality ?? (file.height ? `${file.height}p` : undefined);
  return (
    [file.edition, quality].filter(Boolean).join(' · ') ||
    path.basename(file.path, path.extname(file.path))
  );
}

export interface SourceOptions {
  id: string;
  defaults: DefaultTracks;
  deliveries?: Map<number, SubtitleDelivery>;
}

export function toMediaSource(
  file: MediaFile,
  options: SourceOptions,
): MediaSourceInfo {
  const streams = file.streams.filter((stream) => stream.type !== 'attachment');
  return {
    Id: options.id,
    Name: sourceName(file),
    // Nur der Dateiname: Ordner des Servers gehen die Apps nichts an.
    Path: path.basename(file.path),
    Protocol: 'File',
    EncoderProtocol: 'File',
    Type: 'Default',
    Container: jellyfinContainer(file.container),
    Size: file.size,
    ETag: sourceTag(file),
    RunTimeTicks: toTicks(file.durationMs),
    Bitrate: file.bitrate || null,
    IsRemote: false,
    ReadAtNativeFramerate: false,
    IgnoreDts: false,
    IgnoreIndex: false,
    GenPtsInput: false,
    SupportsTranscoding: true,
    SupportsDirectStream: true,
    SupportsDirectPlay: true,
    IsInfiniteStream: false,
    UseMostCompatibleTranscodingProfile: false,
    RequiresOpening: false,
    RequiresClosing: false,
    RequiresLooping: false,
    SupportsProbing: true,
    VideoType: 'VideoFile',
    TranscodingSubProtocol: 'http',
    HasSegments: false,
    MediaStreams: streams.map((stream) =>
      toMediaStream(stream, options.deliveries?.get(stream.index)),
    ),
    MediaAttachments: [],
    Formats: [],
    RequiredHttpHeaders: {},
    ...(options.defaults.audio !== undefined && {
      DefaultAudioStreamIndex: options.defaults.audio,
    }),
    DefaultSubtitleStreamIndex: options.defaults.subtitle,
  };
}
