/** Der Name steht nur hier. `APP_NAME` in der Umgebung überschreibt ihn. */
export const DEFAULT_APP_NAME = 'Sonovavi';
export const APP_VERSION = '0.19.0';

/**
 * Fassung der Jellyfin-API, die der Server nach außen meldet. Swiftfin
 * verbindet sich ohne Warnung ab 12.1, die TypeScript-Clients ab 10.10.
 * Swiftfin liest nur Angaben mit genau drei Zahlen.
 */
export const JELLYFIN_API_VERSION = '12.4.0';

/** Jellyfin rechnet Zeit in 100-Nanosekunden-Schritten. */
export const TICKS_PER_MS = 10_000;
export const TICKS_PER_SECOND = 10_000_000;

export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mkv',
  '.mp4',
  '.m4v',
  '.mov',
  '.avi',
  '.webm',
  '.ts',
  '.m2ts',
  '.mts',
  '.wmv',
  '.mpg',
  '.mpeg',
  '.ogv',
  '.flv',
  '.3gp',
  '.vob',
  '.divx',
  '.asf',
]);

/** HEIC fehlt: Das ffmpeg im Image (5.1) kann solche Bilder nicht lesen. */
export const PHOTO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);
export const HEIC_EXTENSIONS: ReadonlySet<string> = new Set(['.heic', '.heif']);

export const SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.srt',
  '.vtt',
  '.ass',
  '.ssa',
]);

/** Ab diesem Anteil gilt ein Film als gesehen. */
export const WATCHED_RATIO = 0.92;
/** Unterhalb davon merken wir uns keine Stelle. */
export const RESUME_MIN_MS = 60_000;

/** Farbproben je Film, die als Lichtspur gespeichert werden. */
export const LIGHT_SAMPLES = 240;
/** Farbproben je Film im Archiv, wo alle Filme zugleich stehen. */
export const LIGHT_SAMPLES_WALL = 48;

export const TRICKPLAY_WIDTH = 320;
export const TRICKPLAY_COLUMNS = 10;
export const TRICKPLAY_ROWS = 10;

/** Zur Wahl als Sprache der Angaben je Bibliothek. */
export const METADATA_LANGUAGES = [
  'de',
  'en',
  'fr',
  'es',
  'it',
  'nl',
  'pl',
  'pt',
  'sv',
  'da',
  'tr',
  'ru',
  'ja',
  'ko',
  'zh',
] as const;

/** Güten für vorab umgewandelte Fassungen (H.264 mit AAC in MP4). */
export const VERSION_PROFILES = {
  '1080p': { height: 1080, videoBitrate: 6_000_000 },
  '720p': { height: 720, videoBitrate: 3_000_000 },
} as const;

export type VersionProfileId = keyof typeof VERSION_PROFILES;
export type VersionStatus = 'queued' | 'running' | 'done' | 'failed';
