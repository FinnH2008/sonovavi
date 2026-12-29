import path from 'node:path';
import {
  MediaError,
  normalizeLanguage,
  type DynamicRange,
  type MediaProbe,
  type MediaStreamInfo,
} from '@sonovavi/core';
import { run, type Tools } from './process.js';

interface RawStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  codec_tag_string?: string;
  profile?: string;
  level?: number;
  width?: number;
  height?: number;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  sample_aspect_ratio?: string;
  field_order?: string;
  refs?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  color_transfer?: string;
  color_primaries?: string;
  color_space?: string;
  bit_rate?: string;
  channels?: number;
  channel_layout?: string;
  sample_rate?: string;
  duration?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string>;
  side_data_list?: {
    side_data_type?: string;
    dv_profile?: number;
    dv_bl_signal_compatibility_id?: number;
  }[];
}

interface RawProbe {
  format?: {
    format_name?: string;
    duration?: string;
    bit_rate?: string;
    size?: string;
    tags?: Record<string, string>;
  };
  streams?: RawStream[];
  chapters?: { start_time?: string; tags?: Record<string, string> }[];
}

const TEXT_SUBTITLES = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
]);

const CONTAINERS: Record<string, string> = {
  '.mkv': 'mkv',
  '.webm': 'webm',
  '.mp4': 'mp4',
  '.m4v': 'mp4',
  '.mov': 'mov',
  '.avi': 'avi',
  '.ts': 'ts',
  '.m2ts': 'm2ts',
  '.mts': 'm2ts',
  '.wmv': 'asf',
  '.asf': 'asf',
  '.mpg': 'mpeg',
  '.mpeg': 'mpeg',
  '.vob': 'mpeg',
  '.flv': 'flv',
  '.ogv': 'ogg',
  '.3gp': '3gp',
  '.divx': 'avi',
};

function fraction(value?: string): number | undefined {
  const [top, bottom] = (value ?? '').split('/').map(Number);
  if (!top || !bottom) return undefined;
  return Number((top / bottom).toFixed(3));
}

function dynamicRange(stream: RawStream): DynamicRange {
  const dovi = stream.side_data_list?.find((entry) =>
    /DOVI/i.test(entry.side_data_type ?? ''),
  );
  if (dovi) {
    switch (dovi.dv_bl_signal_compatibility_id) {
      case 1:
      case 6:
        return 'DOVIWithHDR10';
      case 2:
        return 'DOVIWithSDR';
      case 4:
        return 'DOVIWithHLG';
      default:
        return 'DOVI';
    }
  }
  if (stream.color_transfer === 'smpte2084') {
    return stream.side_data_list?.some((entry) =>
      /HDR10\+|SMPTE2094-40|Dynamic HDR10/i.test(entry.side_data_type ?? ''),
    )
      ? 'HDR10Plus'
      : 'HDR10';
  }
  return stream.color_transfer === 'arib-std-b67' ? 'HLG' : 'SDR';
}

function bitDepth(stream: RawStream): number | undefined {
  const raw = Number(stream.bits_per_raw_sample);
  if (raw) return raw;
  const match = /p(\d{2})(?:le|be)$/.exec(stream.pix_fmt ?? '');
  return match ? Number(match[1]) : stream.pix_fmt ? 8 : undefined;
}

function mapStream(raw: RawStream): MediaStreamInfo | undefined {
  const flags = raw.disposition ?? {};
  const tags = Object.fromEntries(
    Object.entries(raw.tags ?? {}).map(([key, value]) => [
      key.toLowerCase(),
      value,
    ]),
  );
  const title = tags.title;
  const language = normalizeLanguage(tags.language);
  const bitrate = Number(raw.bit_rate ?? tags.bps ?? 0);
  const base = {
    index: raw.index,
    codec: raw.codec_name ?? 'unknown',
    isDefault: flags.default === 1,
    isForced: flags.forced === 1 || /\bforced\b|erzwungen/i.test(title ?? ''),
    // Ohne Kennzeichen (Matroska) schreibt ffprobe `[0][0][0][0]`.
    ...(raw.codec_tag_string &&
      !raw.codec_tag_string.startsWith('[') && {
        codecTag: raw.codec_tag_string,
      }),
    ...(raw.profile && { profile: raw.profile }),
    ...(language && { language }),
    ...(title && { title }),
    ...(bitrate > 0 && { bitrate }),
    ...((flags.comment === 1 || /comment|kommentar/i.test(title ?? '')) && {
      isCommentary: true,
    }),
  };
  switch (raw.codec_type) {
    case 'video': {
      // Eingebettete Cover sind keine Videospur.
      if (flags.attached_pic === 1) return undefined;
      const fps = fraction(raw.avg_frame_rate) ?? fraction(raw.r_frame_rate);
      const depth = bitDepth(raw);
      return {
        ...base,
        type: 'video',
        dynamicRange: dynamicRange(raw),
        interlaced: Boolean(
          raw.field_order &&
          !['progressive', 'unknown'].includes(raw.field_order),
        ),
        ...(raw.level && raw.level > 0 && { level: raw.level }),
        ...(raw.width && { width: raw.width }),
        ...(raw.height && { height: raw.height }),
        ...(fps && { fps }),
        ...(depth && { bitDepth: depth }),
        ...(raw.pix_fmt && { pixelFormat: raw.pix_fmt }),
        ...(raw.refs && { refFrames: raw.refs }),
        ...(raw.sample_aspect_ratio && {
          sampleAspect: raw.sample_aspect_ratio,
        }),
        ...(raw.color_transfer && { colorTransfer: raw.color_transfer }),
        ...(raw.color_primaries && { colorPrimaries: raw.color_primaries }),
        ...(raw.color_space && { colorSpace: raw.color_space }),
      };
    }
    case 'audio':
      return {
        ...base,
        type: 'audio',
        ...(raw.channels && { channels: raw.channels }),
        ...(raw.channel_layout && { channelLayout: raw.channel_layout }),
        ...(raw.sample_rate && { sampleRate: Number(raw.sample_rate) }),
      };
    case 'subtitle':
      return {
        ...base,
        type: 'subtitle',
        isTextSubtitle: TEXT_SUBTITLES.has(base.codec),
        isHearingImpaired:
          flags.hearing_impaired === 1 || /\bsdh\b|\bcc\b/i.test(title ?? ''),
      };
    case 'attachment':
      return { ...base, type: 'attachment' };
    default:
      return undefined;
  }
}

export function parseProbe(file: string, raw: RawProbe): MediaProbe {
  const streams = (raw.streams ?? []).flatMap(
    (stream) => mapStream(stream) ?? [],
  );
  const durations = [
    Number(raw.format?.duration),
    ...(raw.streams ?? []).map((stream) => Number(stream.duration)),
  ].filter((value) => Number.isFinite(value) && value > 0);
  const duration = durations[0] ?? 0;
  const chapters = (raw.chapters ?? []).map((chapter, index) => ({
    startMs: Math.round(Number(chapter.start_time ?? 0) * 1000),
    title: chapter.tags?.title ?? `Kapitel ${index + 1}`,
  }));
  const bitrate =
    Number(raw.format?.bit_rate) ||
    (duration ? (Number(raw.format?.size ?? 0) * 8) / duration : 0);
  return {
    container:
      CONTAINERS[path.extname(file).toLowerCase()] ??
      raw.format?.format_name?.split(',')[0] ??
      'unknown',
    durationMs: Math.round(duration * 1000),
    bitrate: Math.round(bitrate),
    streams,
    chapters,
    tags: Object.fromEntries(
      Object.entries(raw.format?.tags ?? {}).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    ),
  };
}

export async function probeFile(
  tools: Tools,
  file: string,
  signal?: AbortSignal,
): Promise<MediaProbe> {
  const { stdout } = await run(
    tools.ffprobe,
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '-show_chapters',
      '-i',
      file,
    ],
    { timeoutMs: 60_000, ...(signal && { signal }) },
  );
  let raw: RawProbe;
  try {
    raw = JSON.parse(stdout.toString('utf8')) as RawProbe;
  } catch (cause) {
    throw new MediaError('ffprobe lieferte keine lesbare Antwort.', { cause });
  }
  const probe = parseProbe(file, raw);
  if (!probe.streams.some((stream) => stream.type === 'video')) {
    throw new MediaError('Die Datei enthält kein Bild.');
  }
  return probe;
}

/** Seitenverhältnis, wie es auf der Leinwand erscheint. */
export function displayAspect(video: MediaStreamInfo): number {
  const [x, y] = (video.sampleAspect ?? '1:1').split(':').map(Number);
  const pixel = x && y ? x / y : 1;
  const width = video.width ?? 16;
  const height = video.height ?? 9;
  const aspect = (width * pixel) / height;
  return Number.isFinite(aspect) && aspect > 0.2 ? aspect : 16 / 9;
}
