import path from 'node:path';
import type { HwAccelMode, MediaStreamInfo } from '@sonovavi/core';
import { HDR_TO_SDR } from './analyze.js';
import { displayAspect } from './probe.js';
import { run, type Tools } from './process.js';

/** Raster beim Umwandeln: Segment n beginnt genau bei n × 6 s. */
export const SEGMENT_SECONDS = 6;

/**
 * Alle Läufe verschieben die Zeitstempel um denselben Betrag. Ohne ihn wären
 * die Anfangswerte bei B-Bildern und AAC negativ, und die Muxer würden nur den
 * ersten Lauf verschieben, spätere Läufe aber nicht.
 */
export const TIMESTAMP_BASE = 1;

export type VideoCodec = 'h264' | 'hevc' | 'vp9';
export type AudioCodec = 'aac' | 'opus' | 'ac3';

export interface EncoderChoice {
  name:
    | 'libx264'
    | 'h264_nvenc'
    | 'h264_qsv'
    | 'h264_vaapi'
    | 'libx265'
    | 'hevc_nvenc'
    | 'hevc_qsv'
    | 'hevc_vaapi';
  /** Vor `-i`, etwa das Öffnen des Grafikgeräts. */
  inputArgs: string[];
  /** Letztes Glied der Filterkette, das Bilder auf die Karte lädt. */
  filterSuffix: string;
  /** Voreinstellungen des Encoders, ohne Bitrate. */
  codecArgs: string[];
}

export const SOFTWARE_ENCODER: EncoderChoice = {
  name: 'libx264',
  inputArgs: [],
  filterSuffix: 'format=yuv420p',
  codecArgs: ['-preset', 'veryfast', '-sc_threshold', '0'],
};

function hardwareEncoder(
  mode: 'nvenc' | 'qsv' | 'vaapi',
  device: string,
): EncoderChoice {
  switch (mode) {
    case 'nvenc':
      return {
        name: 'h264_nvenc',
        inputArgs: [],
        filterSuffix: 'format=yuv420p',
        codecArgs: ['-preset', 'p4', '-forced-idr', '1'],
      };
    case 'qsv':
      return {
        name: 'h264_qsv',
        inputArgs: ['-init_hw_device', `qsv=hw:${device}`],
        filterSuffix: 'format=nv12',
        codecArgs: ['-preset', 'veryfast', '-forced_idr', '1'],
      };
    case 'vaapi':
      return {
        name: 'h264_vaapi',
        inputArgs: ['-vaapi_device', device],
        filterSuffix: 'format=nv12,hwupload',
        codecArgs: [],
      };
  }
}

const SOFTWARE_HEVC: EncoderChoice = {
  name: 'libx265',
  inputArgs: [],
  filterSuffix: 'format=yuv420p',
  codecArgs: [],
};

/**
 * HEVC kommt vom selben Weg wie H.264. Rechnet eine Grafikkarte nur H.264,
 * bleibt es dabei: x265 auf dem Prozessor wäre ein Rückschritt.
 */
export async function detectHevcEncoder(
  tools: Tools,
  h264: EncoderChoice,
): Promise<EncoderChoice | undefined> {
  const choice: EncoderChoice =
    h264.name === 'libx264'
      ? SOFTWARE_HEVC
      : {
          ...h264,
          name: h264.name.replace('h264', 'hevc') as EncoderChoice['name'],
        };
  return (await works(tools, choice)) ? choice : undefined;
}

async function works(tools: Tools, choice: EncoderChoice): Promise<boolean> {
  try {
    await run(
      tools.ffmpeg,
      [
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        ...choice.inputArgs,
        '-f',
        'lavfi',
        '-i',
        'color=c=gray:s=256x144:r=25',
        '-t',
        '0.2',
        '-vf',
        choice.filterSuffix,
        '-c:v',
        choice.name,
        '-f',
        'null',
        '-',
      ],
      { timeoutMs: 5000 },
    );
    return true;
  } catch {
    return false;
  }
}

/** Ein echter Mini-Lauf ist die einzige verlässliche Auskunft über die Karte. */
export async function detectEncoder(
  tools: Tools,
  mode: HwAccelMode,
  device: string,
): Promise<EncoderChoice> {
  if (mode === 'off') return SOFTWARE_ENCODER;
  const order =
    mode === 'auto' ? (['nvenc', 'qsv', 'vaapi'] as const) : ([mode] as const);
  for (const candidate of order) {
    const choice = hardwareEncoder(candidate, device);
    if (await works(tools, choice)) return choice;
  }
  return SOFTWARE_ENCODER;
}

// Codec-Angaben ---------------------------------------------------------------
const AVC_PROFILES: Record<string, string> = {
  'constrained baseline': '42E0',
  baseline: '4200',
  main: '4D40',
  extended: '5800',
  high: '6400',
  'high 10': '6E00',
  'high 4:2:2': '7A00',
  'high 4:4:4 predictive': 'F400',
};

const hex = (value: number) =>
  value.toString(16).padStart(2, '0').toUpperCase();
const two = (value: number) => String(value).padStart(2, '0');

/** H.264-Stufe aus Bildgröße und Bildrate, als Zahl mal zehn. */
export function h264Level(height: number, fps = 24): number {
  const fast = fps > 30.5;
  if (height <= 480) return 30;
  if (height <= 720) return fast ? 32 : 31;
  if (height <= 1088) return fast ? 42 : 40;
  if (height <= 1440) return fast ? 51 : 50;
  return fast ? 52 : 51;
}

/** VP9 und AV1 nennen ffprobe selten eine Stufe; dann entscheidet die Größe. */
function levelBySize(height: number): number {
  if (height <= 480) return 30;
  if (height <= 720) return 31;
  if (height <= 1088) return 40;
  return 50;
}

export function codecString(video: MediaStreamInfo): string {
  const height = video.height ?? 1080;
  const depth = video.bitDepth ?? 8;
  const profile = video.profile?.toLowerCase() ?? '';
  switch (video.codec) {
    case 'h264': {
      const prefix = AVC_PROFILES[profile] ?? (depth > 8 ? '6E00' : '6400');
      return `avc1.${prefix}${hex(video.level ?? h264Level(height, video.fps))}`;
    }
    case 'hevc': {
      const main10 = profile.includes('10') || depth > 8;
      // ffprobe nennt die HEVC-Stufe schon mit 30 multipliziert.
      const level = video.level ?? levelBySize(height) * 3;
      return `hvc1.${main10 ? '2.4' : '1.6'}.L${level}.B0`;
    }
    case 'av1': {
      const level =
        video.level ?? (height <= 720 ? 5 : height <= 1088 ? 8 : 12);
      return `av01.0.${two(level)}M.${two(depth)}`;
    }
    case 'vp9': {
      const level =
        video.level && video.level > 0 ? video.level : levelBySize(height);
      return `vp09.${depth > 8 ? '02' : '00'}.${level}.${two(depth)}`;
    }
    default:
      return video.codec;
  }
}

const AUDIO_CODECS: Record<string, string> = {
  aac: 'mp4a.40.2',
  mp3: 'mp4a.40.34',
  ac3: 'ac-3',
  eac3: 'ec-3',
  opus: 'opus',
  flac: 'fLaC',
};

export function audioCodecString(codec: string): string {
  return AUDIO_CODECS[codec] ?? codec;
}

// Filter ----------------------------------------------------------------------
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** Zielmaße mit quadratischen Pixeln; es wird nie hochgerechnet. */
export function outputSize(
  video: MediaStreamInfo,
  maxHeight?: number,
): { width: number; height: number } {
  const source = video.height ?? 1080;
  const height = even(Math.min(source, maxHeight ?? source));
  return { width: even(height * displayAspect(video)), height };
}

export function defaultVideoBitrate(height: number): number {
  if (height <= 360) return 1_000_000;
  if (height <= 480) return 2_000_000;
  if (height <= 720) return 4_000_000;
  if (height <= 1088) return 8_000_000;
  if (height <= 1440) return 12_000_000;
  return 20_000_000;
}

/**
 * Ein Pfad in einer Filterkette wird zweimal gelesen: erst vom Zerlegen der
 * Kette, dann vom Filter selbst. Deshalb zwei Stufen Maskierung.
 */
export function escapeFilterPath(file: string): string {
  const option = file.replace(/[\\':]/g, '\\$&');
  return option.replace(/[\\'[\],;]/g, '\\$&');
}

export interface BurnedSubtitle {
  stream: MediaStreamInfo;
  /** Stelle unter den eingebetteten Untertiteln, für den libass-Filter. */
  ordinal: number;
}

export interface VideoEncoding {
  mode: 'encode';
  stream: MediaStreamInfo;
  codec: VideoCodec;
  maxHeight?: number;
  bitrate?: number;
  tonemap?: boolean;
  subtitle?: BurnedSubtitle;
}

export interface VideoCopy {
  mode: 'copy';
  stream: MediaStreamInfo;
  /** Vorlauf beim Springen, damit ffmpeg genau auf dem Schlüsselbild landet. */
  preroll: number;
}

export interface AudioArgs {
  mode: 'copy' | 'encode';
  stream: MediaStreamInfo;
  codec?: AudioCodec;
  channels?: number;
  bitrate?: number;
  /** Sprache hervorheben. */
  dialog?: boolean;
  /** Lautstärke angleichen. */
  normalize?: boolean;
}

export interface HlsArgsInput {
  input: string;
  outDir: string;
  segmentType: 'ts' | 'mp4';
  startSegment: number;
  /** Beginn jedes Segments in Sekunden. */
  starts: readonly number[];
  video: VideoCopy | VideoEncoding;
  audio?: AudioArgs;
  encoder: EncoderChoice;
  /**
   * Nummer des Laufs: Init-Datei und ffmpeg-Liste heißen danach, damit ein
   * Neustart nichts überschreibt, was gerade ausgeliefert wird.
   */
  runId: number;
}

export const runInitName = (runId: number) => `init-${runId}.mp4`;
export const runPlaylistName = (runId: number) => `run-${runId}.m3u8`;

/**
 * ffmpeg übersetzt `-ss` bei Containern ohne Sprung auf Anzeigezeiten um
 * 3/23 s nach vorn, wenn das Video B-Bilder hat. Ohne Ausgleich läge ein
 * Sprung eine ganze Gruppe zu früh und die Segmentnummern verschöben sich.
 */
export async function seekPreroll(
  tools: Tools,
  file: string,
  container: string,
): Promise<number> {
  if (container === 'mp4' || container === 'mov') return 0.001;
  const { stdout } = await run(
    tools.ffprobe,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=has_b_frames',
      '-of',
      'csv=p=0',
      '-i',
      file,
    ],
    { timeoutMs: 30_000 },
  );
  return Number.parseInt(stdout.toString('utf8'), 10) > 0
    ? 3 / 23 + 0.001
    : 0.001;
}

export function videoChain(
  input: Pick<HlsArgsInput, 'input' | 'encoder'>,
  video: VideoEncoding,
  seconds: number,
): { args: string[]; map: string } {
  const { stream, subtitle } = video;
  const size = outputSize(stream, video.maxHeight);
  const filters = [
    ...(stream.interlaced ? ['bwdif=mode=send_frame:deint=all'] : []),
    `scale=${size.width}:${size.height}`,
    'setsar=1',
    ...(video.tonemap ? [HDR_TO_SDR] : []),
  ];
  const suffix =
    video.codec === 'h264' || input.encoder.name.startsWith('hevc_')
      ? input.encoder.filterSuffix
      : 'format=yuv420p';
  const source = `[0:${stream.index}]`;

  if (subtitle && !subtitle.stream.isTextSubtitle) {
    const graph = [
      `${source}${filters.join(',')}[base]`,
      `[0:${subtitle.stream.index}]scale=${size.width}:-1[sub]`,
      `[base][sub]overlay=(W-w)/2:(H-h)/2:eof_action=pass,${suffix}[out]`,
    ].join(';');
    return { args: ['-filter_complex', graph], map: '[out]' };
  }
  if (subtitle) {
    const external = subtitle.stream.externalPath;
    const file = external ?? path.resolve(input.input);
    const track = external ? '' : `:stream_index=${subtitle.ordinal}`;
    // Nach dem Sprung beginnt die Zeit bei null, der Untertitel nicht.
    filters.push(
      `setpts=PTS+${seconds}/TB`,
      `subtitles=filename=${escapeFilterPath(file)}${track}`,
      `setpts=PTS-${seconds}/TB`,
    );
  }
  filters.push(suffix);
  return {
    args: ['-filter_complex', `${source}${filters.join(',')}[out]`],
    map: '[out]',
  };
}

export function videoEncoderArgs(
  input: Pick<HlsArgsInput, 'encoder'>,
  video: VideoEncoding,
): string[] {
  const { height } = outputSize(video.stream, video.maxHeight);
  const bitrate = video.bitrate ?? defaultVideoBitrate(height);
  const rate = ['-maxrate', String(bitrate), '-bufsize', String(bitrate * 2)];
  const keyframes = [
    '-g',
    '100000',
    '-force_key_frames',
    `expr:gte(t+0.0001,n_forced*${SEGMENT_SECONDS})`,
  ];
  const fps = video.stream.fps;
  if (video.codec === 'vp9') {
    return [
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '6',
      '-row-mt',
      '1',
      '-b:v',
      String(bitrate),
      ...rate,
      ...keyframes,
    ];
  }
  if (video.codec === 'hevc') {
    const hardware: Partial<Record<EncoderChoice['name'], string[]>> = {
      hevc_nvenc: ['-cq', '26', '-b:v', String(bitrate)],
      hevc_qsv: ['-global_quality', '26'],
      hevc_vaapi: ['-b:v', String(bitrate)],
    };
    const quality = hardware[input.encoder.name];
    if (quality) {
      // Die Voreinstellungen passen zum H.264-Bruder derselben Karte.
      return [
        '-c:v',
        input.encoder.name,
        ...input.encoder.codecArgs,
        ...quality,
        ...rate,
        '-profile:v',
        'main',
        '-tag:v',
        'hvc1',
        ...keyframes,
      ];
    }
    return [
      '-c:v',
      'libx265',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      ...rate,
      '-forced-idr',
      '1',
      '-x265-params',
      'scenecut=0:open-gop=0:log-level=error',
      '-tag:v',
      'hvc1',
      ...keyframes,
    ];
  }
  const quality: Partial<Record<EncoderChoice['name'], string[]>> = {
    libx264: ['-crf', '22'],
    h264_nvenc: ['-cq', '23', '-b:v', String(bitrate)],
    h264_qsv: ['-global_quality', '23'],
    h264_vaapi: ['-b:v', String(bitrate)],
  };
  return [
    '-c:v',
    input.encoder.name,
    ...input.encoder.codecArgs,
    ...(quality[input.encoder.name] ?? []),
    ...rate,
    '-profile:v',
    'high',
    '-level:v',
    String(h264Level(height, fps)),
    ...keyframes,
  ];
}

// Ton -------------------------------------------------------------------------
/** Stereo mit angehobener Mitte: Dialoge bleiben verständlich. */
const DOWNMIX =
  'pan=stereo|FL=0.85*FC+0.7*FL+0.5*SL+0.5*BL+0.3*LFE|FR=0.85*FC+0.7*FR+0.5*SR+0.5*BR+0.3*LFE';

/** Dasselbe für „Dialoge anheben“: Die Mitte trägt, der Rest tritt zurück. */
const DIALOG_DOWNMIX =
  'pan=stereo|FL=FC+0.4*FL+0.25*SL+0.25*BL+0.2*LFE|FR=FC+0.4*FR+0.25*SR+0.25*BR+0.2*LFE';
/** Bei Stereo steckt die Sprache in dem, was beiden Kanälen gemeinsam ist. */
const DIALOG_STEREO = 'pan=stereo|FL=0.75*FL+0.25*FR|FR=0.25*FL+0.75*FR';
const DIALOG_EQ = 'equalizer=f=2500:width_type=o:width=2:g=4';
/** EBU R 128, in einem Durchlauf. */
const LOUDNESS = 'loudnorm=I=-16:TP=-1.5:LRA=11';
const LIMITER = 'alimiter=limit=0.95:level=false';

function audioFilters(
  audio: AudioArgs,
  source: number,
  channels: number,
): string[] {
  const filters = ['aresample=async=1'];
  const downmix = source > 2 && channels <= 2;
  if (!audio.dialog && !audio.normalize) {
    if (downmix) filters.push(`${DOWNMIX},${LIMITER}`);
    else if (channels === 6) filters.push('aformat=channel_layouts=5.1');
    return filters;
  }
  if (downmix) filters.push(audio.dialog ? DIALOG_DOWNMIX : DOWNMIX);
  else if (channels === 6) filters.push('aformat=channel_layouts=5.1');
  if (audio.dialog) {
    if (source === 2 && channels === 2) filters.push(DIALOG_STEREO);
    filters.push(DIALOG_EQ);
  }
  if (audio.normalize) filters.push(LOUDNESS);
  filters.push(LIMITER);
  return filters;
}

export function audioArgs(audio: AudioArgs): string[] {
  if (audio.mode === 'copy') return ['-c:a', 'copy'];
  const codec = audio.codec ?? 'aac';
  const source = audio.stream.channels ?? 2;
  const channels = Math.min(audio.channels ?? 2, source, 6);
  const filters = audioFilters(audio, source, channels);
  const fallback = codec === 'ac3' ? 448_000 : channels > 2 ? 384_000 : 192_000;
  return [
    '-c:a',
    codec === 'opus' ? 'libopus' : codec,
    '-b:a',
    String(audio.bitrate ?? fallback),
    '-ac',
    String(channels),
    '-ar',
    '48000',
    '-af',
    filters.join(','),
  ];
}

/** ffmpeg-Argumente für eine HLS-Umwandlung ab Segment `startSegment`. */
export function buildHlsArgs(input: HlsArgsInput): string[] {
  const { video, audio, startSegment, segmentType } = input;
  const start = input.starts[startSegment] ?? 0;
  const copy = video.mode === 'copy';
  // Beim Kopieren landet der Sprung auf dem Schlüsselbild selbst.
  const seek = startSegment === 0 ? 0 : copy ? start + video.preroll : start;
  const chain = copy
    ? { args: [], map: `0:${video.stream.index}` }
    : videoChain(input, video, seek);
  const fmp4 = segmentType === 'mp4';

  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-nostats',
    '-y',
    ...(copy ? [] : input.encoder.inputArgs),
    ...(seek > 0
      ? [...(copy ? ['-noaccurate_seek'] : []), '-ss', seek.toFixed(6)]
      : []),
    '-i',
    path.resolve(input.input),
    ...chain.args,
    '-map',
    chain.map,
    ...(audio ? ['-map', `0:${audio.stream.index}`] : []),
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    ...(copy
      ? [
          '-c:v',
          'copy',
          '-copypriorss',
          '1',
          ...(video.stream.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
        ]
      : [...videoEncoderArgs(input, video), '-fps_mode', 'passthrough']),
    ...(audio ? audioArgs(audio) : []),
    '-max_muxing_queue_size',
    '2048',
    // FLAC und Opus in MP4 gelten ffmpeg noch als Versuch.
    ...(fmp4 ? ['-strict', 'experimental'] : []),
    '-output_ts_offset',
    (seek + TIMESTAMP_BASE).toFixed(6),
    '-avoid_negative_ts',
    'disabled',
    '-muxdelay',
    '0',
    '-muxpreload',
    '0',
    '-f',
    'hls',
    // Winzige Zielzeit: jedes Schlüsselbild wird eine Grenze, bei jedem Lauf.
    '-hls_time',
    '0.001',
    '-hls_list_size',
    '0',
    '-hls_segment_type',
    fmp4 ? 'fmp4' : 'mpegts',
    ...(fmp4
      ? [
          '-hls_fmp4_init_filename',
          runInitName(input.runId),
          '-hls_segment_options',
          'movflags=+frag_discont',
        ]
      : []),
    '-start_number',
    String(startSegment),
    '-hls_flags',
    'temp_file',
    '-hls_segment_filename',
    path.join(input.outDir, fmp4 ? '%d.m4s' : '%d.ts'),
    path.join(input.outDir, runPlaylistName(input.runId)),
  ];
}
