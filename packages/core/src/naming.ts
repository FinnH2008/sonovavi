import type { ExtraKind } from './domain.js';

/**
 * Liest Titel, Jahr, Staffel, Folge und Fassung aus Datei- und Ordnernamen.
 * Unterstützt die üblichen Schreibweisen von Plex, Jellyfin und Kodi.
 */

export interface ParsedMovie {
  title: string;
  year?: number;
  /** Fassung, etwa „Director's Cut“. */
  edition?: string;
  /** Beschriftung der Kopie, etwa „2160p“. */
  quality?: string;
  part?: number;
  ids: Record<string, string>;
}

export interface ParsedEpisode {
  seriesTitle: string;
  year?: number;
  season: number;
  episode: number;
  episodeEnd?: number;
  title?: string;
  /** Datum bei täglichen Sendungen, ISO-Format. */
  airDate?: string;
  ids: Record<string, string>;
}

const JUNK =
  /\b(?:2160p|1440p|1080[pi]|720p|576[pi]|480[pi]|4k|uhd|hdr10\+?|hdr|dv|dovi|dolby|vision|sdr|blu-?ray|bd-?rip|br-?rip|bdremux|remux|web-?dl|web-?rip|web|hdtv|dvd-?rip|dvd|x26[45]|h\.?26[45]|hevc|avc|av1|xvid|divx|10bit|8bit|aac(?:2\.0|5\.1)?|e-?ac-?3|ac-?3|dts(?:-?hd)?|truehd|atmos|flac|ddp?5\.1|ddp|dd\+|ma|german|deutsch|english|multi|dl|dual|ml|proper|repack|rerip|internal|limited|unrated|extended|uncut|remastered|imax|complete|amzn|nf|dsnp|atvp|hmax|subbed|dubbed|ger|eng)\b/i;

const EDITIONS: readonly [RegExp, string][] = [
  [/\bdirector'?s?[ ._-]?cut\b/i, 'Director’s Cut'],
  [/\bfinal[ ._-]?cut\b/i, 'Final Cut'],
  [/\btheatrical(?:[ ._-]?(?:cut|version|edition))?\b/i, 'Kinofassung'],
  [/\bkinofassung\b/i, 'Kinofassung'],
  [/\bextended(?:[ ._-]?(?:cut|version|edition))?\b/i, 'Extended Edition'],
  [/\blangfassung\b/i, 'Langfassung'],
  [/\bunrated\b/i, 'Unrated'],
  [/\buncut\b/i, 'Uncut'],
  [/\bimax\b/i, 'IMAX'],
  [/\bopen[ ._-]?matte\b/i, 'Open Matte'],
  [/\bcriterion\b/i, 'Criterion'],
  [/\bremastered\b/i, 'Remastered'],
];

const QUALITY = /\b(2160p|1440p|1080p|1080i|720p|576p|480p|4k|uhd)\b/i;

const ID_TAG =
  /[[{(](?:(tmdb|tvdb|imdb)(?:id)?[-=: ])?(tt\d{6,10}|\d{2,9})[\]})]/gi;

/** Liest `{tmdb-603}`, `[imdbid=tt0133093]` und ähnliche Kennungen. */
export function extractIds(name: string): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const match of name.matchAll(ID_TAG)) {
    const value = match[2];
    if (!value) continue;
    const provider =
      match[1]?.toLowerCase() ?? (value.startsWith('tt') ? 'imdb' : undefined);
    if (provider) ids[provider] = value;
  }
  return ids;
}

function stripTags(name: string): string {
  return name
    .replace(/\{edition-[^}]*\}/gi, ' ')
    .replace(/[[{(](?:tmdb|tvdb|imdb)(?:id)?[-=: ][^\]})]*[\]})]/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ');
}

function tidy(value: string): string {
  let text = value;
  // Punkte und Unterstriche nur dann als Leerzeichen lesen, wenn keine da sind.
  if (!/\s/.test(text.trim())) text = text.replace(/[._]+/g, ' ');
  else text = text.replace(/_+/g, ' ');
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–.,]+|[\s\-–,([]+$/g, '')
    .trim();
}

function cutJunk(value: string): string {
  const spaced = /\s/.test(value.trim()) ? value : value.replace(/[._]+/g, ' ');
  const match = JUNK.exec(spaced);
  // Beginnt der Name selbst mit so einem Wort („Web“), bleibt er stehen.
  return match && match.index > 1 ? spaced.slice(0, match.index) : spaced;
}

function findYear(name: string): { year: number; index: number } | undefined {
  const limit = new Date().getFullYear() + 2;
  const bracketed = [...name.matchAll(/[([](\d{4})[)\]]/g)].at(-1);
  if (bracketed) {
    const year = Number(bracketed[1]);
    if (year >= 1888 && year <= limit) return { year, index: bracketed.index };
  }
  // Letzte freistehende Jahreszahl, damit „2001 A Space Odyssey 1968“ stimmt.
  const loose = [...name.matchAll(/(?<=[\s._-])(\d{4})(?=$|[\s._-])/g)].at(-1);
  if (loose) {
    const year = Number(loose[1]);
    if (year >= 1888 && year <= limit) return { year, index: loose.index };
  }
  return undefined;
}

export function detectEdition(name: string): string | undefined {
  const tagged = /\{edition-([^}]+)\}/i.exec(name)?.[1];
  if (tagged) return tagged.trim();
  return EDITIONS.find(([pattern]) => pattern.test(name))?.[1];
}

export function detectQuality(name: string): string | undefined {
  const match = QUALITY.exec(name)?.[1]?.toLowerCase();
  if (!match) return undefined;
  return match === '4k' || match === 'uhd' ? '2160p' : match;
}

export function parseMovieName(
  baseName: string,
  folderName?: string,
): ParsedMovie {
  const read = (raw: string): ParsedMovie => {
    const stripped = stripTags(raw);
    const found = findYear(stripped);
    const head = found ? stripped.slice(0, found.index) : cutJunk(stripped);
    const title = tidy(cutJunk(tidy(head))) || tidy(stripped) || raw;
    const edition = detectEdition(raw);
    const quality = detectQuality(raw);
    const part =
      /(?:^|[\s._-])(?:cd|disc|disk|part|pt|teil)[\s._-]?(\d{1,2})$/i.exec(
        raw,
      )?.[1];
    return {
      title: title.replace(
        /[\s._-](?:cd|disc|disk|part|pt|teil)[\s._-]?\d{1,2}$/i,
        '',
      ),
      ids: extractIds(raw),
      ...(found && { year: found.year }),
      ...(edition && { edition }),
      ...(quality && { quality }),
      ...(part && { part: Number(part) }),
    };
  };

  const own = read(baseName);
  if (!folderName) return own;
  const folder = read(folderName);
  // Ein Ordner „Titel (Jahr)“ ist zuverlässiger als ein roher Release-Name.
  if (folder.year && (!own.year || folder.year === own.year)) {
    return {
      ...own,
      title: folder.title,
      year: folder.year,
      ids: { ...own.ids, ...folder.ids },
    };
  }
  return { ...own, ids: { ...folder.ids, ...own.ids } };
}

const EPISODE_PATTERNS: readonly RegExp[] = [
  /[Ss](\d{1,4})[\s._-]*[Ee](\d{1,4})(?:[\s._-]*(?:-|[Ee]|-[Ee])(\d{1,4})(?!\d|p))?/,
  /(?:^|[\s._[(-])(\d{1,2})x(\d{1,3})(?:-(?:\d{1,2}x)?(\d{1,3}))?(?=$|[\s._\])-])/,
  /(?:staffel|season)[\s._-]*(\d{1,3}).*?(?:folge|episode|ep)[\s._-]*(\d{1,4})/i,
];

const SEASON_FOLDER =
  /^(?:staffel|season|series|s)[\s._-]*(\d{1,4})\b|^(\d{1,2})\.?\s*staffel\b/i;
const SPECIALS_FOLDER = /^(?:specials?|extras?|season 0+|staffel 0+)$/i;

export function parseSeasonFolder(name: string): number | undefined {
  if (SPECIALS_FOLDER.test(name.trim())) return 0;
  const match = SEASON_FOLDER.exec(name.trim());
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : Number(value);
}

export function parseSeriesFolder(
  name: string,
): Pick<ParsedMovie, 'title' | 'year' | 'ids'> {
  const parsed = parseMovieName(name);
  return {
    title: parsed.title,
    ids: parsed.ids,
    ...(parsed.year && { year: parsed.year }),
  };
}

/**
 * @param segments Ordner unterhalb der Bibliothek, von außen nach innen.
 */
export function parseEpisodeName(
  baseName: string,
  segments: readonly string[],
): ParsedEpisode | undefined {
  const folders = [...segments];
  const last = folders.at(-1);
  const folderSeason = last ? parseSeasonFolder(last) : undefined;
  if (folderSeason !== undefined) folders.pop();
  const seriesFolder = folders[0];

  const cleaned = stripTags(baseName);
  let season: number | undefined;
  let episode: number | undefined;
  let episodeEnd: number | undefined;
  let airDate: string | undefined;
  let start = 0;
  let end = 0;

  for (const pattern of EPISODE_PATTERNS) {
    const match = pattern.exec(cleaned);
    if (!match) continue;
    season = Number(match[1]);
    episode = Number(match[2]);
    const until = match[3] ? Number(match[3]) : undefined;
    if (until !== undefined && until > episode && until - episode < 20) {
      episodeEnd = until;
    }
    start = match.index;
    end = match.index + match[0].length;
    break;
  }

  if (episode === undefined) {
    const daily = /(\d{4})[\s._-](\d{2})[\s._-](\d{2})/.exec(cleaned);
    if (daily) {
      airDate = `${daily[1]}-${daily[2]}-${daily[3]}`;
      season = Number(daily[1]);
      episode = Number(daily[2]) * 100 + Number(daily[3]);
      start = daily.index;
      end = daily.index + daily[0].length;
    }
  }

  if (episode === undefined) {
    // „Folge 12“ oder die durchlaufende Zählung vieler Anime: „Titel - 12“.
    const absolute =
      /(?:folge|episode|ep\.?|e)[\s._-]*(\d{1,4})\b/i.exec(cleaned) ??
      /(?:^|\s-\s)(\d{1,4})(?:v\d)?(?=$|[\s._-])/.exec(cleaned);
    if (!absolute || (!seriesFolder && absolute.index === 0)) return undefined;
    season = folderSeason ?? 1;
    episode = Number(absolute[1]);
    start = absolute.index;
    end = absolute.index + absolute[0].length;
  }

  const series = seriesFolder
    ? parseSeriesFolder(seriesFolder)
    : parseSeriesFolder(cleaned.slice(0, start));
  if (!series.title) return undefined;

  // Release-Namen („…S03E01.720p.WEB“) haben oft gar keinen Folgentitel.
  const tail = cleaned.slice(end);
  const rest = tidy(tail);
  const isReleaseName = !/\s/.test(tail.trim());
  const junkAt = isReleaseName ? (JUNK.exec(rest)?.index ?? -1) : -1;
  const title = tidy(junkAt >= 0 ? rest.slice(0, junkAt) : cutJunk(rest));
  return {
    seriesTitle: series.title,
    season: season ?? folderSeason ?? 1,
    episode,
    ids: series.ids,
    ...(series.year && { year: series.year }),
    ...(episodeEnd && { episodeEnd }),
    ...(title.length > 1 && { title }),
    ...(airDate && { airDate }),
  };
}

const EXTRA_FOLDERS: Record<string, ExtraKind> = {
  trailers: 'trailer',
  trailer: 'trailer',
  extras: 'other',
  extra: 'other',
  bonus: 'other',
  'behind the scenes': 'behind',
  'making of': 'behind',
  'deleted scenes': 'deleted',
  interviews: 'interview',
  featurettes: 'featurette',
  scenes: 'scene',
  shorts: 'short',
  'theme-music': 'theme',
  backdrops: 'theme',
  other: 'other',
};

const EXTRA_SUFFIXES: Record<string, ExtraKind> = {
  trailer: 'trailer',
  behindthescenes: 'behind',
  deleted: 'deleted',
  deletedscene: 'deleted',
  interview: 'interview',
  featurette: 'featurette',
  scene: 'scene',
  short: 'short',
  extra: 'other',
  other: 'other',
  clip: 'scene',
};

export function detectExtra(
  baseName: string,
  parentFolder?: string,
): { kind: ExtraKind; title: string } | undefined {
  const suffix = /[-._ ]([a-z]+)$/i.exec(baseName);
  const bySuffix = suffix?.[1] && EXTRA_SUFFIXES[suffix[1].toLowerCase()];
  if (bySuffix && baseName[suffix.index] === '-') {
    return { kind: bySuffix, title: tidy(baseName.slice(0, suffix.index)) };
  }
  const byFolder = parentFolder && EXTRA_FOLDERS[parentFolder.toLowerCase()];
  return byFolder ? { kind: byFolder, title: tidy(baseName) } : undefined;
}

const LANGUAGE_CODES: Record<string, string> = {
  de: 'ger',
  deu: 'ger',
  ger: 'ger',
  german: 'ger',
  deutsch: 'ger',
  en: 'eng',
  eng: 'eng',
  english: 'eng',
  englisch: 'eng',
  fr: 'fre',
  fra: 'fre',
  fre: 'fre',
  french: 'fre',
  es: 'spa',
  spa: 'spa',
  spanish: 'spa',
  it: 'ita',
  ita: 'ita',
  italian: 'ita',
  pt: 'por',
  por: 'por',
  nl: 'dut',
  nld: 'dut',
  dut: 'dut',
  pl: 'pol',
  pol: 'pol',
  ru: 'rus',
  rus: 'rus',
  tr: 'tur',
  tur: 'tur',
  ja: 'jpn',
  jpn: 'jpn',
  ko: 'kor',
  kor: 'kor',
  zh: 'chi',
  chi: 'chi',
  zho: 'chi',
  ar: 'ara',
  ara: 'ara',
  sv: 'swe',
  swe: 'swe',
  da: 'dan',
  dan: 'dan',
  no: 'nor',
  nor: 'nor',
  fi: 'fin',
  fin: 'fin',
  cs: 'cze',
  cze: 'cze',
  ces: 'cze',
  hu: 'hun',
  hun: 'hun',
  uk: 'ukr',
  ukr: 'ukr',
};

/** Vereinheitlicht auf dreistellige Kürzel, wie sie in Mediendateien stehen. */
export function normalizeLanguage(value?: string): string | undefined {
  if (!value) return undefined;
  const key = value.toLowerCase().split(/[-_]/)[0] ?? '';
  if (!key || key === 'und') return undefined;
  return LANGUAGE_CODES[key] ?? (key.length === 3 ? key : undefined);
}

export function parseSubtitleSuffix(suffix: string): {
  language?: string;
  isForced: boolean;
  isHearingImpaired: boolean;
  title?: string;
} {
  const parts = suffix.split('.').filter(Boolean);
  let language: string | undefined;
  let isForced = false;
  let isHearingImpaired = false;
  const rest: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'forced' || lower === 'foreign') isForced = true;
    else if (['sdh', 'hi', 'cc'].includes(lower)) isHearingImpaired = true;
    else if (lower === 'default') continue;
    else if (!language && normalizeLanguage(lower)) {
      language = normalizeLanguage(lower);
    } else rest.push(part);
  }
  return {
    isForced,
    isHearingImpaired,
    ...(language && { language }),
    ...(rest.length > 0 && { title: rest.join(' ') }),
  };
}

/** Sortiertitel ohne führenden Artikel: „Der Pate“ steht unter P. */
export function sortTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/^(?:der|die|das|ein|eine|the|an?|le|la|les|el|los|il)\s+/, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\d+/g, (digits) => digits.padStart(6, '0'))
    .trim();
}

/** Vergleichsform für den Abgleich mit Metadatendiensten. */
export function matchKey(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\bund\b/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Ähnlichkeit zweier Titel von 0 bis 1 (Dice über Buchstabenpaare). */
export function titleSimilarity(a: string, b: string): number {
  const left = matchKey(a);
  const right = matchKey(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const pairs = (text: string) => {
    const map = new Map<string, number>();
    for (let i = 0; i < text.length - 1; i += 1) {
      const pair = text.slice(i, i + 2);
      map.set(pair, (map.get(pair) ?? 0) + 1);
    }
    return map;
  };
  const leftPairs = pairs(left);
  let shared = 0;
  for (const [pair, count] of pairs(right)) {
    shared += Math.min(count, leftPairs.get(pair) ?? 0);
  }
  return (2 * shared) / Math.max(1, left.length + right.length - 2);
}
