/** Zielnamen nach der Ordnung von Plex und Jellyfin, wie der Scanner sie liest. */
import path from 'node:path';
import {
  parseMovieName,
  parseSeasonFolder,
  titleSimilarity,
} from '@sonovavi/core';
import type { ItemRow, MediaFile } from '@sonovavi/db';

const MAX_BYTES = 180;

/** Macht aus einem Titel einen Namen, den jedes Dateisystem annimmt. */
export function safeName(value: string): string {
  let name = value
    .replace(/\p{Cc}/gu, '')
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[/\\]/g, '-')
    .replace(/[*?"<>|[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  while (Buffer.byteLength(name) > MAX_BYTES) name = name.slice(0, -1);
  return name.trim();
}

const two = (value: number) => String(value).padStart(2, '0');

const withYear = (title: string, year: number | null) => {
  const name = safeName(title);
  return year && name && !/\(\d{4}\)$/.test(name) ? `${name} (${year})` : name;
};

function qualityOf(file: MediaFile): string | undefined {
  if (file.quality) return file.quality;
  if (!file.height || !file.width) return undefined;
  if (file.width >= 3000) return '2160p';
  if (file.width >= 1800) return '1080p';
  return file.width >= 1200 ? '720p' : '480p';
}

export interface NamingInput {
  item: ItemRow;
  series: ItemRow | undefined;
  file: MediaFile;
  /** Der Titel hat mehrere Fassungen. */
  versions: boolean;
  /** Pfad unterhalb der Bibliothek, Dateiname zuletzt. */
  segments: readonly string[];
}

/** Liefert den Zielpfad unterhalb der Bibliothek oder den Grund dagegen. */
export function targetOf(
  input: NamingInput,
): { segments: string[] } | { problem: string } {
  const { item, series, file, versions, segments } = input;
  const folders = segments.slice(0, -1);
  const current = segments.at(-1) ?? '';
  const extension = path.extname(current);
  const quality = versions ? qualityOf(file) : undefined;
  const suffix =
    (quality ? ` - ${quality}` : '') + (file.part ? ` - part${file.part}` : '');
  const named = (parts: string[]) =>
    parts.some((part) => !safeName(part))
      ? { problem: 'Aus dem Titel lässt sich kein Dateiname bilden.' }
      : { segments: parts };

  if (item.type === 'movie') {
    const base = withYear(item.title, item.year);
    const edition = file.edition ? safeName(file.edition) : '';
    const name = `${base}${edition ? ` {edition-${edition}}` : ''}${suffix}`;
    const folder = folders.at(-1);
    // Ein eigener Filmordner wird ersetzt, eine Rubrik wie „Action“ bleibt.
    const own =
      folder !== undefined &&
      [item.title, parseMovieName(current.slice(0, -extension.length)).title]
        .map((title) => titleSimilarity(parseMovieName(folder).title, title))
        .some((score) => score >= 0.6);
    const above = own ? folders.slice(0, -1) : folders;
    if (!base) return named(['']);
    return named([...above, base, `${name}${extension}`]);
  }

  if (item.type === 'episode') {
    if (!series || item.number === null || item.season_number === null) {
      return { problem: 'Serie, Staffel oder Folge sind unbekannt.' };
    }
    const show = withYear(series.title, series.year);
    const season = item.season_number;
    const date = item.premiere_date;
    const daily =
      date !== null &&
      season === Number(date.slice(0, 4)) &&
      item.number ===
        Number(date.slice(5, 7)) * 100 + Number(date.slice(8, 10));
    const code = daily
      ? date
      : `S${two(season)}E${two(item.number)}${item.number_end ? `-E${two(item.number_end)}` : ''}`;
    // Eine Zahl am Anfang läse der Scanner als Ende einer Doppelfolge.
    const title = /^(?:Folge \d+$|\d)/.test(item.title)
      ? ''
      : safeName(item.title).slice(0, 80);
    const folder = folders.at(-1);
    const seasonFolder =
      folder !== undefined && parseSeasonFolder(folder) === season
        ? folder
        : `Season ${two(season)}`;
    if (!show) return named(['']);
    return named([
      show,
      daily ? `Season ${season}` : seasonFolder,
      `${show} - ${code}${title ? ` - ${title}` : ''}${suffix}${extension}`,
    ]);
  }

  if (item.type === 'video') {
    const name = safeName(item.title);
    if (!name) return named(['']);
    return named([...folders, `${name}${suffix}${extension}`]);
  }
  return { problem: 'Bonusmaterial wird nicht umbenannt.' };
}
