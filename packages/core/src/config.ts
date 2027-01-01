import path from 'node:path';
import { z } from 'zod';
import { DEFAULT_APP_NAME } from './constants.js';
import { ConfigError } from './errors.js';

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .default(fallback ? 'true' : 'false')
    .transform((value) =>
      value === '' ? fallback : value === 'true' || value === '1',
    );

const int = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

export const HWACCEL_MODES = ['auto', 'off', 'vaapi', 'qsv', 'nvenc'] as const;
export type HwAccelMode = (typeof HWACCEL_MODES)[number];

export const EnvSchema = z.object({
  APP_NAME: z.string().trim().min(1).max(60).default(DEFAULT_APP_NAME),
  HOST: z.string().default('0.0.0.0'),
  PORT: int(8096, 0, 65535),
  DATA_DIR: z.string().default('./data'),
  /** Ordner, die der Einrichtungsassistent zur Auswahl anbietet. */
  MEDIA_ROOTS: z.string().default('/filme,/serien,/videos,/media,/mnt'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  TRUST_PROXY: flag(false),
  SESSION_TTL_DAYS: int(180, 1, 3650),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  HWACCEL: z.enum(HWACCEL_MODES).default('auto'),
  VAAPI_DEVICE: z.string().default('/dev/dri/renderD128'),
  MAX_TRANSCODES: int(3, 1, 32),
  /** HEVC als Ausgabe, wenn der Client es abspielt und ein Encoder da ist. */
  TRANSCODE_HEVC: flag(false),
  ANALYSIS_ENABLED: flag(true),
  SCAN_INTERVAL_MINUTES: int(60, 0, 10_080),
  DISCOVERY_ENABLED: flag(true),
  METADATA_LANGUAGE: z.string().default('de'),
  METADATA_COUNTRY: z.string().length(2).default('DE'),
  METADATA_ONLINE: flag(true),
  /** Offizieller IMDb-Datensatz mit Wertungen, ohne Schlüssel. */
  IMDB_DATASET_ENABLED: flag(true),
  TMDB_API_KEY: z.string().default(''),
  OMDB_API_KEY: z.string().default(''),
  MDBLIST_API_KEY: z.string().default(''),
  FANART_API_KEY: z.string().default(''),
  OPENSUBTITLES_API_KEY: z.string().default(''),
  OPENSUBTITLES_USERNAME: z.string().default(''),
  OPENSUBTITLES_PASSWORD: z.string().default(''),
});

type Env = z.infer<typeof EnvSchema>;

export interface AppConfig extends Omit<Env, 'MEDIA_ROOTS' | 'DATA_DIR'> {
  dataDir: string;
  mediaRoots: string[];
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Ungültige Konfiguration: ${details}`);
  }
  const { MEDIA_ROOTS, DATA_DIR, ...rest } = parsed.data;
  return {
    ...rest,
    dataDir: path.resolve(DATA_DIR),
    mediaRoots: MEDIA_ROOTS.split(/[,;]/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => path.resolve(entry)),
  };
}
