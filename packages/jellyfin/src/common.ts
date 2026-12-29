import { TICKS_PER_MS } from '@sonovavi/core';

export function toTicks(ms: number): number {
  return Math.max(0, Math.round(ms * TICKS_PER_MS));
}

export function fromTicks(ticks: number): number {
  return ticks / TICKS_PER_MS;
}

/** Jellyfin-Apps lesen Zeitpunkte nur als ISO 8601 mit `Z`. */
export function isoDate(ms: number): string {
  return new Date(ms).toISOString();
}

/** Aus „2024-05-01“ oder einem vollen Zeitstempel; Unlesbares entfällt. */
export function isoDay(value: string | null): string | undefined {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : isoDate(time);
}

const CODEC_ALIASES: Record<string, string> = {
  hdmv_pgs_subtitle: 'pgssub',
  pgs: 'pgssub',
  dvd_subtitle: 'dvdsub',
  dvb_subtitle: 'dvbsub',
  srt: 'subrip',
  vtt: 'webvtt',
  h265: 'hevc',
  avc: 'h264',
  dca: 'dts',
};

/** ffprobe und die Geräteprofile nennen dasselbe verschieden. */
export function codecKey(codec: string): string {
  const lower = codec.trim().toLowerCase();
  return CODEC_ALIASES[lower] ?? lower;
}

const CONTAINER_ALIASES: Record<string, string> = {
  matroska: 'mkv',
  m4v: 'mp4',
  mpegts: 'ts',
  m2ts: 'ts',
  mts: 'ts',
};

export function containerKey(container: string): string {
  const lower = container.trim().toLowerCase();
  return CONTAINER_ALIASES[lower] ?? lower;
}

/** Name des Containers, wie er an die Apps geht und in Stream-Adressen steht. */
export function jellyfinContainer(container: string): string {
  return container === 'm2ts' ? 'ts' : container;
}

/** Kommagetrennte Liste aus Profilen; leer heißt „alles“. */
export function csv(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** `-mkv,avi` schließt aus, `mp4,mkv` zählt auf, leer lässt alles zu. */
export function listAllows(
  list: string | null | undefined,
  value: string,
  normalize: (entry: string) => string,
): boolean {
  let entries = csv(list);
  if (entries.length === 0) return true;
  const excluding = entries[0]?.startsWith('-') ?? false;
  if (excluding) entries = entries.map((entry) => entry.replace(/^-/, ''));
  const found = entries.map(normalize).includes(normalize(value));
  return excluding ? !found : found;
}
