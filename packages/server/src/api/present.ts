/** Wandelt Zeilen aus der Datenbank in die Formen des API-Vertrags. */
import {
  describeLight,
  resampleColors,
  type ApiFile,
  type ApiLight,
  type ApiSegment,
  type ApiTrack,
  type ApiTrickplay,
  type Badge,
  type MediaStreamInfo,
} from '@sonovavi/core';
import type {
  LightRow,
  MediaFile,
  SegmentRow,
  TrickplayInfo,
} from '@sonovavi/db';

const BIBLIOGRAPHIC: Record<string, string> = {
  ger: 'de',
  deu: 'de',
  eng: 'en',
  fre: 'fr',
  fra: 'fr',
  spa: 'es',
  ita: 'it',
  jpn: 'ja',
  kor: 'ko',
  chi: 'zh',
  zho: 'zh',
  dut: 'nl',
  nld: 'nl',
  cze: 'cs',
  ces: 'cs',
  gre: 'el',
  ell: 'el',
  ice: 'is',
  rum: 'ro',
  ron: 'ro',
  slo: 'sk',
  per: 'fa',
  por: 'pt',
  rus: 'ru',
  pol: 'pl',
  swe: 'sv',
  nor: 'no',
  dan: 'da',
  fin: 'fi',
  tur: 'tr',
  hun: 'hu',
  ara: 'ar',
  hin: 'hi',
  heb: 'he',
  tha: 'th',
  ukr: 'uk',
};

/** „ger“, „deu“ und „de-DE“ meinen dasselbe. Unbestimmtes wird leer. */
export function languageKey(code: string | null | undefined): string {
  if (!code) return '';
  const base = code.toLowerCase().split(/[-_]/)[0] ?? '';
  if (['und', 'mul', 'zxx', 'mis'].includes(base)) return '';
  return BIBLIOGRAPHIC[base] ?? base;
}

const NAMES = new Intl.DisplayNames(['de'], { type: 'language' });

function languageName(code: string | undefined): string {
  const key = languageKey(code);
  if (!/^[a-z]{2,3}$/.test(key)) return 'Unbekannte Sprache';
  return NAMES.of(key) ?? key;
}

const CODECS: Record<string, string> = {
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
  webvtt: 'WebVTT',
  hdmv_pgs_subtitle: 'PGS',
  dvd_subtitle: 'VobSub',
};

const CHANNELS: Record<number, string> = {
  1: 'Mono',
  2: 'Stereo',
  6: '5.1',
  7: '6.1',
  8: '7.1',
};

const hasAtmos = (stream: MediaStreamInfo) =>
  /atmos/i.test(`${stream.profile ?? ''} ${stream.title ?? ''}`);

function codecName(stream: MediaStreamInfo): string {
  if (stream.codec === 'dts' && stream.profile?.startsWith('DTS')) {
    return stream.profile;
  }
  if (stream.codec.startsWith('pcm_')) return 'PCM';
  return CODECS[stream.codec] ?? stream.codec.toUpperCase();
}

function toTrack(file: MediaFile, stream: MediaStreamInfo): ApiTrack {
  const subtitle = stream.type === 'subtitle';
  const isText = stream.isTextSubtitle !== false;
  const channels = stream.channels
    ? (CHANNELS[stream.channels] ?? `${stream.channels} Kanäle`)
    : undefined;
  const label = [
    languageName(stream.language),
    subtitle ? undefined : channels,
    codecName(stream) + (hasAtmos(stream) ? ' Atmos' : ''),
    stream.isForced ? 'erzwungen' : undefined,
    stream.isHearingImpaired ? 'für Hörgeschädigte' : undefined,
    stream.isCommentary ? 'Kommentar' : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    index: stream.index,
    ...(stream.language && { language: stream.language }),
    label,
    codec: stream.codec,
    ...(stream.channels && { channels: stream.channels }),
    isDefault: stream.isDefault,
    isForced: stream.isForced,
    isCommentary: stream.isCommentary ?? false,
    ...(subtitle && { isText }),
    ...(subtitle &&
      isText && { url: `/api/subtitles/${file.id}/${stream.index}.vtt` }),
  };
}

/**
 * Die übliche Bezeichnung richtet sich nach der Breite: Ein Breitwandfilm mit
 * 1920 × 800 Bildpunkten heißt trotzdem 1080p.
 */
function resolution(file: MediaFile): string | undefined {
  const { width, height } = file;
  if (!width || !height) return undefined;
  const steps: readonly (readonly [string, number, number])[] = [
    ['2160p', 3000, 1700],
    ['1440p', 2200, 1200],
    ['1080p', 1700, 900],
    ['720p', 1100, 650],
    ['576p', 700, 540],
    ['480p', 600, 400],
  ];
  const step = steps.find(([, w, h]) => width >= w || height >= h);
  return step?.[0] ?? `${String(height)}p`;
}

export function fileLabel(file: MediaFile): string {
  const quality = file.quality ?? resolution(file);
  return [file.edition, quality].filter(Boolean).join(' · ') || 'Original';
}

export function toApiFile(file: MediaFile, includePath = false): ApiFile {
  const video = file.streams.find((stream) => stream.type === 'video');
  const tracks = (type: 'audio' | 'subtitle') =>
    file.streams
      .filter((stream) => stream.type === type)
      .map((stream) => toTrack(file, stream));
  return {
    id: file.id,
    label: fileLabel(file),
    ...(includePath && { path: file.path }),
    size: file.size,
    container: file.container,
    durationMs: file.durationMs,
    bitrate: file.bitrate,
    ...(file.width !== null && { width: file.width }),
    ...(file.height !== null && { height: file.height }),
    ...(video?.fps && { fps: video.fps }),
    videoCodec: video?.codec ?? '',
    dynamicRange: file.dynamicRange ?? 'SDR',
    audio: tracks('audio'),
    subtitles: tracks('subtitle'),
    analyzed: file.analyzedAt !== null,
  };
}

export function badgesOf(files: readonly MediaFile[]): Badge[] {
  const badges = new Set<Badge>();
  for (const file of files) {
    if ((file.width ?? 0) >= 3000) badges.add('4K');
    if (file.dynamicRange?.startsWith('DOVI')) badges.add('Dolby Vision');
    else if (file.dynamicRange && file.dynamicRange !== 'SDR') {
      badges.add('HDR');
    }
    for (const stream of file.streams) {
      if (stream.type !== 'audio') continue;
      if (hasAtmos(stream)) badges.add('Atmos');
      if (/DTS[:\s-]?X\b/i.test(stream.profile ?? '')) badges.add('DTS:X');
    }
    if (/\b3d\b/i.test(`${file.edition ?? ''} ${file.quality ?? ''}`)) {
      badges.add('3D');
    }
  }
  return [...badges];
}

export function lightSample(row: LightRow, samples: number): string {
  return Buffer.from(resampleColors(row.colors, samples)).toString('base64');
}

export function toApiLight(row: LightRow): ApiLight {
  return {
    colors: row.colors.toString('base64'),
    brightness: row.brightness,
    warmth: row.warmth,
    saturation: row.saturation,
    tempo: row.tempo,
    tempoCurve: JSON.parse(row.tempo_curve) as number[],
    words: describeLight(row),
    ...(row.aspect !== null && { aspect: row.aspect }),
    ...(row.stinger_ms !== null && { stingerMs: row.stinger_ms }),
  };
}

export function toApiTrickplay(
  fileId: string,
  info: TrickplayInfo,
): ApiTrickplay {
  return {
    url: `/api/trickplay/${fileId}/{n}.jpg`,
    width: info.width,
    height: info.height,
    columns: info.columns,
    rows: info.rows,
    count: info.count,
    intervalMs: info.intervalMs,
  };
}

export const toApiSegment = (row: SegmentRow): ApiSegment => ({
  kind: row.kind,
  startMs: row.start_ms,
  endMs: row.end_ms,
  source: row.source,
});
