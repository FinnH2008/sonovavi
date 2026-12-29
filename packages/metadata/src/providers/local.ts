import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { normalizeRating, type ImageKind, type Rating } from '@sonovavi/core';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type {
  FoundCredit,
  FoundEpisode,
  FoundImage,
  FoundSeason,
  LookupInput,
  MetadataProvider,
  ProviderContext,
  TitleDetails,
} from '../types.js';
import {
  compact,
  isoDate,
  list,
  many,
  minutesToMs,
  num,
  obj,
  positive,
  str,
  strings,
  uniqueBy,
  yearOf,
  type Json,
} from '../util.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  htmlEntities: true,
});

async function readText(file: string): Promise<string | undefined> {
  try {
    return (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
}

async function fileNames(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((entry) => !entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  } catch {
    return [];
  }
}

/** Eine NFO kann mehrere Wurzeln und dahinter noch eine Adresse enthalten. */
function xmlBlocks(text: string, tag: string): Json[] {
  const blocks =
    text.match(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, 'g')) ?? [];
  return (
    blocks
      // Viele Programme schreiben „&“ in Adressen und Titeln unmaskiert.
      .map((block) => block.replace(/&(?!(?:#\d+|#x[\da-f]+|\w+);)/gi, '&amp;'))
      .filter((block) => XMLValidator.validate(block) === true)
      .map((block) => obj(obj(parser.parse(block))[tag]))
  );
}

/** Kennungen aus Adressen, wie Kodi sie in „URL-NFOs“ ablegt. */
function idsFromText(text: string): Record<string, string> {
  const found: Record<string, string | undefined> = {
    imdb: /\btt\d{7,}\b/.exec(text)?.[0],
    tmdb: /themoviedb\.org\/(?:movie|tv)\/(\d+)/.exec(text)?.[1],
    tvdb: /thetvdb\.com\/[^\s<]*?[?&]id=(\d+)/.exec(text)?.[1],
  };
  return compact(
    Object.fromEntries(
      Object.entries(found).flatMap(([key, value]) =>
        value ? [[key, value]] : [],
      ),
    ),
  );
}

function nfoIds(node: Json): Record<string, string> {
  const ids: Record<string, string> = {};
  const legacy = str(node['id']);
  if (legacy?.startsWith('tt')) ids['imdb'] = legacy;
  for (const [tag, key] of [
    ['imdbid', 'imdb'],
    ['tmdbid', 'tmdb'],
    ['tvdbid', 'tvdb'],
  ] as const) {
    const value = str(node[tag]);
    if (value) ids[key] = value;
  }
  for (const entry of many(node['uniqueid'])) {
    const value = str(obj(entry)['#text']);
    const type = str(obj(entry)['@_type'])?.toLowerCase();
    if (value && type) ids[type === 'themoviedb' ? 'tmdb' : type] = value;
  }
  return ids;
}

/** `<genre>Action / Thriller</genre>` kommt genauso vor wie mehrere Elemente. */
function split(value: unknown): string[] {
  return strings(many(value).flatMap((entry) => str(entry)?.split('/') ?? []));
}

function httpsUrl(value: unknown): string | undefined {
  const url = str(value);
  return url?.startsWith('https://') ? url : undefined;
}

function nfoCredits(node: Json): FoundCredit[] {
  const people = (value: unknown, kind: FoundCredit['kind']) =>
    split(value).map((name) => ({ name, kind }));
  const actors = list(node['actor']).flatMap((actor): FoundCredit[] => {
    const name = str(actor['name']);
    if (!name) return [];
    return [
      compact({
        name,
        kind: 'actor' as const,
        role: str(actor['role']),
        imageUrl: httpsUrl(actor['thumb']),
        tmdbId: str(actor['tmdbid']),
      }),
    ];
  });
  return uniqueBy(
    [
      ...people(node['director'], 'director'),
      ...people(node['credits'], 'writer'),
      ...actors,
    ],
    (credit) => `${credit.kind}:${credit.name}`,
  );
}

const RATING_SOURCES: Record<string, string> = {
  imdb: 'IMDb',
  tmdb: 'TMDB',
  themoviedb: 'TMDB',
  metacritic: 'Metacritic',
  tomatometerallcritics: 'Rotten Tomatoes',
  tomatometerallaudience: 'Rotten Tomatoes Audience',
  trakt: 'Trakt',
  letterboxd: 'Letterboxd',
};

function nfoRatings(node: Json): Rating[] {
  return list(obj(node['ratings'])['rating']).flatMap((rating): Rating[] => {
    const name = str(rating['@_name']);
    const value = positive(rating['value']);
    if (!name || value === undefined) return [];
    return [
      compact({
        source: RATING_SOURCES[name.toLowerCase()] ?? name,
        value,
        max: positive(rating['@_max']) ?? 10,
        votes: positive(rating['votes']),
      }),
    ];
  });
}

function nfoCertificate(node: Json, country: string): string | undefined {
  const entries = [...split(node['mpaa']), ...split(node['certification'])];
  const prefix = country === 'DE' ? /^(?:DE|Germany)\s*:\s*/i : undefined;
  const own = prefix && entries.find((entry) => prefix.test(entry));
  const chosen = own ?? entries[0];
  if (!chosen) return undefined;
  const bare = chosen
    .replace(/^Rated\s+/i, '')
    .replace(/^[A-Za-z]+\s*:\s*/, '');
  const foreign = !own && /^[A-Za-z]+\s*:/.test(chosen);
  return normalizeRating(bare, foreign ? 'US' : country);
}

function nfoTrailer(value: unknown): string | undefined {
  const text = str(value);
  const kodi = /plugin\.video\.youtube.*[?&]video_?id=([\w-]+)/.exec(
    text ?? '',
  )?.[1];
  return kodi ? `https://www.youtube.com/watch?v=${kodi}` : httpsUrl(text);
}

function nfoImages(node: Json): FoundImage[] {
  const kinds: Record<string, ImageKind> = {
    poster: 'poster',
    clearlogo: 'logo',
    landscape: 'thumb',
    banner: 'banner',
  };
  const thumbs = many(node['thumb']).flatMap((entry): FoundImage[] => {
    const url = httpsUrl(obj(entry)['#text'] ?? entry);
    const kind = kinds[str(obj(entry)['@_aspect']) ?? 'poster'];
    return url && kind ? [{ kind, url }] : [];
  });
  const fanart = many(obj(node['fanart'])['thumb']).flatMap(
    (entry): FoundImage[] => {
      const url = httpsUrl(obj(entry)['#text'] ?? entry);
      return url ? [{ kind: 'backdrop', url }] : [];
    },
  );
  return [...thumbs, ...fanart];
}

function detailsFromNfo(node: Json, ctx: ProviderContext): TitleDetails {
  const premiereDate =
    isoDate(node['premiered']) ?? isoDate(node['releasedate']);
  const status = str(node['status'])?.toLowerCase();
  const set = node['set'];
  const setName = str(obj(set)['name']) ?? str(set);
  const rating = positive(node['rating']);
  const ratings = nfoRatings(node);
  const main = ratings.find((entry) => entry.max === 10);
  return compact<TitleDetails>({
    ids: nfoIds(node),
    title: str(node['title']),
    originalTitle: str(node['originaltitle']),
    tagline: str(node['tagline']),
    overview: str(node['plot']) ?? str(node['outline']),
    year: positive(node['year']) ?? yearOf(premiereDate),
    premiereDate,
    endDate: isoDate(node['enddate']),
    status:
      status === 'continuing'
        ? 'running'
        : status === 'ended'
          ? 'ended'
          : undefined,
    runtimeMs: minutesToMs(node['runtime']),
    ratingLabel: nfoCertificate(node, ctx.country),
    score: rating ?? main?.value,
    criticScore: positive(node['criticrating']),
    country: str(many(node['country'])[0]),
    trailerUrl: nfoTrailer(node['trailer']),
    genres: split(node['genre']),
    studios: strings(many(node['studio'])),
    keywords: strings(many(node['tag'])),
    credits: nfoCredits(node),
    ratings,
    images: nfoImages(node),
    collection: setName ? { id: `local:${setName}`, name: setName } : undefined,
  });
}

const IMAGE_NAMES: [ImageKind, string][] = [
  ['poster', '(?:poster|folder|cover)'],
  ['backdrop', '(?:fanart|backdrop)-?\\d*'],
  ['logo', '(?:clearlogo|logo)'],
  ['thumb', '(?:thumb|landscape)'],
  ['banner', 'banner'],
];
const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)$/i;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Bilder im Ordner; `stem` ist der Dateiname des Films ohne Endung. */
export async function findLocalImages(
  folder: string,
  stem?: string,
): Promise<FoundImage[]> {
  const names = (await fileNames(folder)).filter((name) =>
    IMAGE_EXTENSION.test(name),
  );
  const found: FoundImage[] = [];
  for (const [kind, pattern] of IMAGE_NAMES) {
    const prefixes = stem ? [`${escapeRegExp(stem)}-`, ''] : [''];
    // Bilder mit dem Namen des Films gelten vor den allgemeinen.
    for (const prefix of prefixes) {
      const test = new RegExp(`^${prefix}${pattern}$`, 'i');
      for (const name of names) {
        if (test.test(name.replace(IMAGE_EXTENSION, ''))) {
          found.push({
            kind,
            url: path.join(folder, name),
            score: prefix ? 2 : 1,
          });
        }
      }
    }
  }
  return found;
}

async function seasonPosters(folder: string): Promise<FoundSeason[]> {
  return (await fileNames(folder)).flatMap((name): FoundSeason[] => {
    const match = /^season(\d+|-specials)-poster\.(?:jpe?g|png|webp)$/i.exec(
      name,
    )?.[1];
    if (!match) return [];
    const season = match.startsWith('-') ? 0 : Number(match);
    return [{ season, posterUrl: path.join(folder, name) }];
  });
}

/** Folgenangaben zu einer Videodatei oder NFO; Doppelfolgen ergeben mehrere. */
export async function readEpisodeNfo(file: string): Promise<FoundEpisode[]> {
  const folder = path.dirname(file);
  const stem = path.basename(file, path.extname(file));
  const text = await readText(path.join(folder, `${stem}.nfo`));
  if (text === undefined) return [];
  const still = (await findLocalImages(folder, stem)).find(
    (image) => image.kind === 'thumb' && image.score === 2,
  );
  return xmlBlocks(text, 'episodedetails').flatMap((node): FoundEpisode[] => {
    const season = num(node['season']);
    const episode = num(node['episode']);
    if (season === undefined || episode === undefined) return [];
    return [
      compact<FoundEpisode>({
        season,
        episode,
        title: str(node['title']),
        overview: str(node['plot']) ?? str(node['outline']),
        airDate: isoDate(node['aired']),
        runtimeMs: minutesToMs(node['runtime']),
        score: positive(node['rating']) ?? nfoRatings(node)[0]?.value,
        stillUrl: still?.url ?? httpsUrl(many(node['thumb'])[0]),
        ids: nfoIds(node),
        credits: nfoCredits(node),
      }),
    ];
  });
}

async function fetchLocal(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const folder =
    input.folder ?? (input.file ? path.dirname(input.file) : undefined);
  if (!folder) return undefined;
  const movie = input.kind === 'movie';
  const stem =
    movie && input.file
      ? path.basename(input.file, path.extname(input.file))
      : undefined;
  const tag = movie ? 'movie' : 'tvshow';
  const candidates = movie
    ? [...(stem ? [`${stem}.nfo`] : []), 'movie.nfo']
    : ['tvshow.nfo'];

  let details: TitleDetails = {};
  for (const name of candidates) {
    const text = await readText(path.join(folder, name));
    if (text === undefined) continue;
    const node = xmlBlocks(text, tag)[0];
    details = node ? detailsFromNfo(node, ctx) : {};
    // Kaputtes XML oder nur eine Adresse: die Kennungen reichen zum Zuordnen.
    details.ids = { ...idsFromText(text), ...details.ids };
    compact(details);
    if (Object.keys(details).length > 0) break;
  }

  const images = [
    ...(await findLocalImages(folder, stem)),
    ...(details.images ?? []),
  ];
  const seasons = movie ? [] : await seasonPosters(folder);
  const result = compact<TitleDetails>({ ...details, images, seasons });
  return Object.keys(result).length > 0 ? result : undefined;
}

export const local: MetadataProvider = {
  id: 'local',
  name: 'Lokale Dateien',
  description: 'NFO-Dateien und Bilder, die neben den Videos liegen.',
  needsKey: false,
  kinds: ['movie', 'series', 'anime'],
  provides: ['Beschreibung', 'Besetzung', 'Bewertungen', 'Bilder'],
  fetch: fetchLocal,
};
