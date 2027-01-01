/** ffmpeg-Aufrufe für Sender. Alles hier gilt für ffmpeg 5.1 bis 8. */
import { run, type EncoderChoice, type Tools } from '@sonovavi/media';

/**
 * Was ffmpeg beim Lesen eines Senders öffnen darf, auch in verschachtelten
 * Listen: kein `file:`, `concat:`, `data:` und keine anderen Sonderwege.
 */
export const PROTOCOLS = 'http,https,tcp,tls,crypto,httpproxy';
/** Nur Container, die Sender liefern; so bleibt `concat` als Format außen vor. */
const FORMATS =
  'hls,mpegts,mpeg,mov,mp4,matroska,webm,flv,aac,ac3,eac3,mp3,h264,hevc,webvtt';

const inputArgs = (url: string): string[] => [
  '-protocol_whitelist',
  PROTOCOLS,
  '-format_whitelist',
  FORMATS,
  // Mikrosekunden: Ein stummer Sender hält den Tuner nicht fest.
  '-rw_timeout',
  '15000000',
  '-i',
  url,
];

const QUIET = ['-hide_banner', '-nostdin', '-loglevel', 'error'];

export interface StreamInfo {
  copyVideo: boolean;
  copyAudio: boolean;
  interlaced: boolean;
  height: number;
}

/** Was Browser ohne Umwandeln können. Im Zweifel wird umgewandelt. */
export async function probeStream(
  tools: Tools,
  url: string,
): Promise<StreamInfo> {
  const { stdout } = await run(
    tools.ffprobe,
    [
      '-v',
      'error',
      '-analyzeduration',
      '3000000',
      '-show_entries',
      'stream=codec_type,codec_name,pix_fmt,field_order,height,channels',
      '-of',
      'json',
      ...inputArgs(url),
    ],
    { timeoutMs: 20_000 },
  );
  const { streams = [] } = JSON.parse(stdout.toString('utf8')) as {
    streams?: Record<string, string | number | undefined>[];
  };
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const interlaced = ['tt', 'bb', 'tb', 'bt'].includes(
    String(video?.field_order),
  );
  return {
    copyVideo:
      video?.codec_name === 'h264' &&
      video.pix_fmt === 'yuv420p' &&
      !interlaced,
    copyAudio: audio?.codec_name === 'aac' && Number(audio.channels) <= 2,
    interlaced,
    height: Number(video?.height) || 720,
  };
}

export function liveArgs(input: {
  url: string;
  info: StreamInfo;
  encoder: EncoderChoice;
  /** Bild und Ton zusammen, in Bit je Sekunde. */
  maxBitrate: number | undefined;
  playlist: string;
  segments: string;
}): string[] {
  const { info, encoder, maxBitrate } = input;
  const copy = info.copyVideo && !maxBitrate;
  const height = Math.min(info.height, 1080);
  const wanted = height > 720 ? 6_000_000 : 3_500_000;
  const bitrate = maxBitrate
    ? Math.min(wanted, Math.max(300_000, maxBitrate - 192_000))
    : wanted;
  const filters = [
    ...(info.interlaced ? ['yadif'] : []),
    `scale=-2:${height - (height % 2)}`,
    encoder.filterSuffix,
  ];
  return [
    ...QUIET,
    '-nostats',
    '-y',
    ...(copy ? [] : encoder.inputArgs),
    '-fflags',
    '+genpts+discardcorrupt',
    ...inputArgs(input.url),
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    ...(copy
      ? ['-c:v', 'copy']
      : [
          '-vf',
          filters.join(','),
          '-c:v',
          encoder.name,
          ...encoder.codecArgs,
          '-b:v',
          String(bitrate),
          '-maxrate',
          String(bitrate),
          '-bufsize',
          String(bitrate * 2),
          '-force_key_frames',
          'expr:gte(t,n_forced*2)',
        ]),
    ...(info.copyAudio
      ? ['-c:a', 'copy']
      : ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160000']),
    '-max_muxing_queue_size',
    '2048',
    '-f',
    'hls',
    '-hls_time',
    '2',
    '-hls_list_size',
    '10',
    '-hls_flags',
    'delete_segments+temp_file+omit_endlist',
    '-hls_segment_filename',
    input.segments,
    input.playlist,
  ];
}

/** Aufnahme ohne Umwandeln als MPEG-TS auf die Standardausgabe. */
export function recordArgs(url: string, seconds: number): string[] {
  return [
    ...QUIET,
    ...inputArgs(url),
    '-t',
    String(Math.max(1, Math.ceil(seconds))),
    '-sn',
    '-dn',
    '-c',
    'copy',
    '-f',
    'mpegts',
    'pipe:1',
  ];
}

/** Meldungen von ffmpeg ohne Adressen, sie können Zugangsdaten enthalten. */
export const withoutUrls = (text: string): string =>
  text.replace(/https?:\/\/\S+/gi, '…').trim();
