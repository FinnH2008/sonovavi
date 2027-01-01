import type { CardItem } from '@sonovavi/core/browser';

const MINUTE = 60_000;

/** „1 Std. 48 Min.“ */
export function duration(ms: number | undefined): string {
  if (!ms) return '';
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${String(minutes)} Min.`;
  const rest = minutes % 60;
  return `${String(Math.floor(minutes / 60))} Std.${rest ? ` ${String(rest)} Min.` : ''}`;
}

/** „1:04:09“ */
export function timecode(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h
    ? `${String(h)}:${String(m).padStart(2, '0')}:${s}`
    : `${String(m)}:${s}`;
}

const clockFormat = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
});
export const clock = (at: number | Date): string => clockFormat.format(at);

const dateFormat = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
export function date(value: number | string | undefined): string {
  if (value === undefined) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : dateFormat.format(parsed);
}

export function bytes(size: number): string {
  if (size < 1024) return `${String(size)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('de-DE', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[unit] ?? ''}`;
}

export function years(item: CardItem): string {
  if (item.year === undefined) return '';
  if (item.type !== 'series') return String(item.year);
  if (item.endYear === item.year) return String(item.year);
  return `${String(item.year)} bis ${item.endYear ? String(item.endYear) : 'heute'}`;
}

export function episodeLabel(
  item: Pick<CardItem, 'number' | 'numberEnd' | 'seasonNumber'>,
): string {
  if (item.number === undefined) return '';
  const end = item.numberEnd ? `–${String(item.numberEnd)}` : '';
  return item.seasonNumber === 0
    ? `Special ${String(item.number)}${end}`
    : `S${String(item.seasonNumber ?? 1)} F${String(item.number)}${end}`;
}

export const score = (value: number | undefined): string =>
  value === undefined
    ? ''
    : value.toLocaleString('de-DE', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });

export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString('de-DE')} ${count === 1 ? one : many}`;
}

/** Anteil des Gesehenen, 0 bis 1. */
export const progress = (item: CardItem): number =>
  item.positionMs > 0 && item.runtimeMs
    ? Math.min(1, item.positionMs / item.runtimeMs)
    : 0;

const COUNTRY = new Intl.DisplayNames(['de'], { type: 'region' });
const LANGUAGE = new Intl.DisplayNames(['de'], { type: 'language' });
export function languageName(code: string | undefined | null): string {
  if (!code) return '';
  try {
    return LANGUAGE.of(code) ?? code;
  } catch {
    return code;
  }
}
export function countryName(code: string | undefined): string {
  if (!code) return '';
  if (!/^[A-Z]{2}$/.test(code)) return code;
  return COUNTRY.of(code) ?? code;
}
