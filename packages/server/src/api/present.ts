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
  type Chapter,
  type MediaStreamInfo,
  type PlayPart,
} from '@sonovavi/core';
import type { Timeline } from '../playback/parts.js';
import type {
  createFileRepo,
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

type FileRepo = ReturnType<typeof createFileRepo>;

/** Kapitel, Abschnitte, Lichtspur und Vorschaubilder über alle Teile. */
export function toApiTimeline(
  files: FileRepo,
  timeline: Timeline,
): {
  parts: PlayPart[];
  chapters: Chapter[];
  segments: ApiSegment[];
  lightTrack?: ApiLight;
} {
  const parts = timeline.parts.map(({ file, offsetMs }) => {
    const trickplay = files.trickplayOf(file.id);
    return {
      fileId: file.id,
      offsetMs,
      durationMs: file.durationMs,
      ...(trickplay && { trickplay: toApiTrickplay(file.id, trickplay) }),
    };
  });
  const chapters = timeline.parts.flatMap(({ file, offsetMs }) =>
    file.chapters.map((chapter) => ({
      ...chapter,
      startMs: chapter.startMs + offsetMs,
    })),
  );
  const segments = timeline.parts.flatMap(({ file, offsetMs }) =>
    files.segments(file.id).map((row) => {
      const segment = toApiSegment(row);
      return {
        ...segment,
        startMs: segment.startMs + offsetMs,
        endMs: segment.endMs + offsetMs,
      };
    }),
  );
  const light = mergeLight(files, timeline);
  return {
    parts,
    chapters,
    segments,
    ...(light && { lightTrack: light }),
  };
}

/** Nur wenn jeder Teil vermessen ist, sonst stünde die Welle schief. */
function mergeLight(files: FileRepo, timeline: Timeline): ApiLight | undefined {
  const rows = timeline.parts.flatMap(
    (part) => files.light(part.file.id) ?? [],
  );
  const [first] = rows;
  const last = rows.at(-1);
  if (!first || !last || rows.length !== timeline.parts.length) {
    return undefined;
  }
  // Jeder Teil bekommt so viele Proben, wie er Anteil am Film hat.
  const share = (total: number) =>
    timeline.parts.map(({ file }) =>
      Math.max(1, Math.round((total * file.durationMs) / timeline.durationMs)),
    );
  const colors = share(240).map((count, i) =>
    Buffer.from(resampleColors((rows[i] as LightRow).colors, count)),
  );
  const curves = rows.map((row) => JSON.parse(row.tempo_curve) as number[]);
  const length = curves.reduce((sum, curve) => sum + curve.length, 0);
  const tempoCurve = share(length).flatMap((count, i) => {
    const curve = curves[i] ?? [];
    return Array.from(
      { length: count },
      (_, j) => curve[Math.floor((j * curve.length) / count)] ?? 0,
    );
  });
  const stinger = last.stinger_ms;
  const { stingerMs: _, ...look } = toApiLight(first);
  return {
    ...look,
    colors: Buffer.concat(colors).toString('base64'),
    tempoCurve,
    ...(stinger !== null && {
      stingerMs: stinger + (timeline.parts.at(-1)?.offsetMs ?? 0),
    }),
  };
}
