import type {
  MediaStream,
  SubtitleDeliveryMethod,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { MediaStreamInfo } from '@sonovavi/core';
import { codecKey } from './common.js';
import { languageName } from './languages.js';

export interface SubtitleDelivery {
  method: SubtitleDeliveryMethod;
  url?: string;
}

const CODEC_LABELS: Record<string, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  mpeg2video: 'MPEG-2',
  mpeg4: 'MPEG-4',
  vc1: 'VC-1',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  aac: 'AAC',
  opus: 'Opus',
  flac: 'FLAC',
  mp3: 'MP3',
  subrip: 'SRT',
  ass: 'ASS',
  ssa: 'SSA',
  webvtt: 'WebVTT',
  mov_text: 'MP4-Text',
  pgssub: 'PGS',
  dvdsub: 'VobSub',
  dvbsub: 'DVB',
};

const CHANNEL_LABELS: Record<number, string> = {
  1: 'Mono',
  2: 'Stereo',
  6: '5.1',
  7: '6.1',
  8: '7.1',
};

const RANGE_LABELS: Record<string, string> = {
  HDR10: 'HDR10',
  HDR10Plus: 'HDR10+',
  HLG: 'HLG',
  DOVI: 'Dolby Vision',
  DOVIWithHDR10: 'Dolby Vision',
  DOVIWithHLG: 'Dolby Vision',
  DOVIWithSDR: 'Dolby Vision',
};

export function resolutionLabel(width: number, height: number): string {
  if (width >= 3000 || height >= 2000) return '4K';
  if (width >= 2400 || height >= 1400) return '1440p';
  if (width >= 1800 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  return `${height}p`;
}

function aspectRatio(stream: MediaStreamInfo): string | undefined {
  const { width, height } = stream;
  if (!width || !height) return undefined;
  const [x, y] = (stream.sampleAspect ?? '1:1').split(':').map(Number);
  const ratio = (width * (x && y ? x / y : 1)) / height;
  const known = [
    [16 / 9, '16:9'],
    [4 / 3, '4:3'],
    [2.39, '2.39:1'],
    [2.35, '2.35:1'],
    [1.85, '1.85:1'],
    [1, '1:1'],
  ] as const;
  const match = known.find(([value]) => Math.abs(value - ratio) < 0.015);
  return match ? match[1] : `${ratio.toFixed(2)}:1`;
}

export function isAnamorphic(stream: MediaStreamInfo): boolean {
  const [x, y] = (stream.sampleAspect ?? '1:1').split(':').map(Number);
  return Boolean(x && y && x !== y);
}

export function hasAtmos(stream: MediaStreamInfo): boolean {
  return /atmos/i.test(`${stream.profile ?? ''} ${stream.title ?? ''}`);
}

function codecLabel(stream: MediaStreamInfo): string {
  const key = codecKey(stream.codec);
  if (key === 'dts' && stream.profile?.startsWith('DTS')) return stream.profile;
  if (key.startsWith('pcm_')) return 'PCM';
  return CODEC_LABELS[key] ?? key.toUpperCase();
}

function displayTitle(stream: MediaStreamInfo): string {
  if (stream.type === 'video') {
    return [
      stream.width && stream.height
        ? resolutionLabel(stream.width, stream.height)
        : undefined,
      codecLabel(stream),
      RANGE_LABELS[stream.dynamicRange ?? 'SDR'],
    ]
      .filter(Boolean)
      .join(' ');
  }
  const language = languageName(stream.language);
  const title = stream.title?.trim();
  return [
    language ?? title ?? 'Unbekannt',
    language && title && title.toLowerCase() !== language.toLowerCase()
      ? title
      : undefined,
    codecLabel(stream),
    stream.type === 'audio' && stream.channels
      ? (CHANNEL_LABELS[stream.channels] ?? `${stream.channels} Kanäle`)
      : undefined,
    hasAtmos(stream) ? 'Atmos' : undefined,
    stream.isDefault ? 'Standard' : undefined,
    stream.isForced ? 'Erzwungen' : undefined,
    stream.isHearingImpaired ? 'Hörgeschädigte' : undefined,
    stream.externalPath ? 'Extern' : undefined,
  ]
    .filter(Boolean)
    .join(' - ');
}

export function toMediaStream(
  stream: MediaStreamInfo,
  delivery?: SubtitleDelivery,
): MediaStream {
  const codec = codecKey(stream.codec);
  const video = stream.type === 'video';
  const subtitle = stream.type === 'subtitle';
  const range = video ? (stream.dynamicRange ?? 'SDR') : 'Unknown';
  const text = subtitle && stream.isTextSubtitle !== false;
  const aspect = video ? aspectRatio(stream) : undefined;
  return {
    Codec: codec,
    Type: video ? 'Video' : stream.type === 'audio' ? 'Audio' : 'Subtitle',
    Index: stream.index,
    Language: stream.language ?? null,
    Title: stream.title ?? null,
    DisplayTitle: displayTitle(stream),
    Profile: stream.profile ?? null,
    Level: stream.level ?? null,
    BitRate: stream.bitrate ?? null,
    BitDepth: stream.bitDepth ?? null,
    Width: stream.width ?? null,
    Height: stream.height ?? null,
    AverageFrameRate: stream.fps ?? null,
    RealFrameRate: stream.fps ?? null,
    ReferenceFrameRate: stream.fps ?? null,
    PixelFormat: stream.pixelFormat ?? null,
    RefFrames: stream.refFrames ?? null,
    Channels: stream.channels ?? null,
    ChannelLayout: stream.channelLayout ?? null,
    SampleRate: stream.sampleRate ?? null,
    ColorSpace: stream.colorSpace ?? null,
    ColorTransfer: stream.colorTransfer ?? null,
    ColorPrimaries: stream.colorPrimaries ?? null,
    ...(stream.codecTag && { CodecTag: stream.codecTag }),
    ...(aspect && { AspectRatio: aspect }),
    ...(video && {
      IsAnamorphic: isAnamorphic(stream),
      IsAVC: codec === 'h264',
    }),
    VideoRange:
      range === 'Unknown' ? 'Unknown' : range === 'SDR' ? 'SDR' : 'HDR',
    VideoRangeType: range,
    AudioSpatialFormat:
      stream.type === 'audio' && hasAtmos(stream) ? 'DolbyAtmos' : 'None',
    IsInterlaced: stream.interlaced ?? false,
    IsDefault: stream.isDefault,
    IsForced: stream.isForced,
    IsHearingImpaired: stream.isHearingImpaired ?? false,
    IsOriginal: false,
    IsExternal: stream.externalPath !== undefined,
    IsTextSubtitleStream: text,
    SupportsExternalStream: text,
    ...(delivery && {
      DeliveryMethod: delivery.method,
      ...(delivery.url && {
        DeliveryUrl: delivery.url,
        IsExternalUrl: false,
      }),
    }),
  };
}
