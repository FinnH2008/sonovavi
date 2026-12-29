import { requestJson, withQuery } from '../http.js';
import { rankHits } from '../score.js';
import type {
  FoundCredit,
  FoundEpisode,
  FoundImage,
  FoundSeason,
  LookupInput,
  MetadataProvider,
  ProviderContext,
  SearchHit,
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
  stripHtml,
  strings,
  uniqueBy,
  yearOf,
  type Json,
} from '../util.js';

const API = 'https://api.tvmaze.com';

async function get(ctx: ProviderContext, url: string | URL): Promise<unknown> {
  return requestJson(ctx, 'tvmaze', url);
}

const original = (value: unknown) => str(obj(value)['original']);

async function search(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<SearchHit[]> {
  if (input.kind !== 'series') return [];
  const body = await get(
    ctx,
    withQuery(`${API}/search/shows`, { q: input.title }),
  );
  return rankHits(
    input,
    list(body).map((entry) => {
      const show = obj(entry['show']);
      return compact({
        provider: 'tvmaze',
        id: str(show['id']) ?? '',
        title: str(show['name']) ?? '',
        year: yearOf(isoDate(show['premiered'])),
        overview: stripHtml(show['summary']),
        posterUrl: str(obj(show['image'])['medium']),
      });
    }),
  );
}

async function showId(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<string | undefined> {
  if (input.ids['tvmaze']) return input.ids['tvmaze'];
  for (const [source, param] of [
    ['imdb', 'imdb'],
    ['tvdb', 'thetvdb'],
  ] as const) {
    const id = input.ids[source];
    if (!id) continue;
    // Die Suche leitet auf /shows/:id weiter; fetch folgt von selbst.
    const show = await get(
      ctx,
      withQuery(`${API}/lookup/shows`, { [param]: id }),
    );
    const found = str(obj(show)['id']);
    if (found) return found;
  }
  return undefined;
}

const STATUS: Record<string, TitleDetails['status']> = {
  Running: 'running',
  Ended: 'ended',
  'In Development': 'planned',
};

const LANGUAGES: Record<string, string> = {
  English: 'en',
  German: 'de',
  French: 'fr',
  Spanish: 'es',
  Italian: 'it',
  Japanese: 'ja',
  Korean: 'ko',
  Chinese: 'zh',
  Danish: 'da',
  Swedish: 'sv',
  Norwegian: 'no',
  Portuguese: 'pt',
  Turkish: 'tr',
};

const IMAGE_TYPES: Record<string, FoundImage['kind']> = {
  poster: 'poster',
  background: 'backdrop',
  banner: 'banner',
};

function showImages(show: Json, embedded: Json): FoundImage[] {
  const found = list(embedded['images'])
    // „main“ zuerst: das ist das Bild, das TVmaze selbst zeigt.
    .sort((a, b) => Number(b['main'] === true) - Number(a['main'] === true))
    .flatMap((entry): FoundImage[] => {
      const kind = IMAGE_TYPES[str(entry['type']) ?? ''];
      const resolutions = obj(entry['resolutions']);
      const full = obj(resolutions['original']);
      const url = str(full['url']);
      if (!kind || !url) return [];
      return [
        compact<FoundImage>({
          kind,
          url,
          previewUrl: str(obj(resolutions['medium'])['url']),
          width: positive(full['width']),
          height: positive(full['height']),
        }),
      ];
    });
  const poster = original(show['image']);
  if (poster && !found.some((entry) => entry.kind === 'poster')) {
    found.unshift({ kind: 'poster', url: poster });
  }
  return found;
}

function showCredits(embedded: Json): FoundCredit[] {
  const toCredit = (
    person: Json,
    kind: FoundCredit['kind'],
    role?: string,
  ): FoundCredit[] => {
    const name = str(person['name']);
    return name
      ? [compact({ name, kind, role, imageUrl: original(person['image']) })]
      : [];
  };
  const creators = list(embedded['crew'])
    .filter((entry) => entry['type'] === 'Creator')
    .flatMap((entry) => toCredit(obj(entry['person']), 'creator'));
  const cast = list(embedded['cast']).flatMap((entry) =>
    toCredit(
      obj(entry['person']),
      'actor',
      str(obj(entry['character'])['name']),
    ),
  );
  return uniqueBy(
    [...creators, ...cast],
    (credit) => `${credit.kind}:${credit.name}`,
  );
}

async function fetchShow(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  if (input.kind !== 'series') return undefined;
  const id = await showId(input, ctx);
  if (!id) return undefined;
  const embeds = ['episodes', 'cast', 'crew', 'seasons', 'images']
    .map((name) => `embed[]=${name}`)
    .join('&');
  const body = await get(
    ctx,
    `${API}/shows/${encodeURIComponent(id)}?${embeds}`,
  );
  if (body === undefined) return undefined;
  const show = obj(body);
  const embedded = obj(show['_embedded']);
  const externals = obj(show['externals']);
  const network = obj(show['network']);
  const channel = obj(show['webChannel']);
  const premiereDate = isoDate(show['premiered']);
  const score = positive(obj(show['rating'])['average']);

  const ids: Record<string, string> = { tvmaze: id };
  const imdb = str(externals['imdb']);
  const tvdb = str(externals['thetvdb']);
  if (imdb) ids['imdb'] = imdb;
  if (tvdb) ids['tvdb'] = tvdb;

  const episodes = list(embedded['episodes']).flatMap(
    (entry): FoundEpisode[] => {
      const season = num(entry['season']);
      // Specials ohne Nummer lassen sich keiner Datei zuordnen.
      const episode = num(entry['number']);
      if (season === undefined || episode === undefined) return [];
      const tvmazeId = str(entry['id']);
      return [
        compact<FoundEpisode>({
          season,
          episode,
          title: str(entry['name']),
          overview: stripHtml(entry['summary']),
          airDate: isoDate(entry['airdate']),
          runtimeMs: minutesToMs(entry['runtime']),
          score: positive(obj(entry['rating'])['average']),
          stillUrl: original(entry['image']),
          ids: tvmazeId ? { tvmaze: tvmazeId } : undefined,
        }),
      ];
    },
  );
  const seasons = list(embedded['seasons']).flatMap((entry): FoundSeason[] => {
    const season = num(entry['number']);
    if (season === undefined) return [];
    return [
      compact<FoundSeason>({
        season,
        title: str(entry['name']),
        overview: stripHtml(entry['summary']),
        airDate: isoDate(entry['premiereDate']),
        posterUrl: original(entry['image']),
      }),
    ];
  });

  return compact<TitleDetails>({
    ids,
    title: str(show['name']),
    overview: stripHtml(show['summary']),
    year: yearOf(premiereDate),
    premiereDate,
    endDate: isoDate(show['ended']),
    status: STATUS[str(show['status']) ?? ''],
    runtimeMs: minutesToMs(show['averageRuntime'] ?? show['runtime']),
    score,
    language: LANGUAGES[str(show['language']) ?? ''],
    country: str(obj(network['country'] ?? channel['country'])['code']),
    homepage: str(show['officialSite']),
    genres: strings([
      ...many(show['genres']),
      // Die Art steht getrennt von den Genres.
      show['type'] === 'Animation' ? 'Animation' : undefined,
    ]),
    networks: strings([network['name'], channel['name']]),
    credits: showCredits(embedded),
    ratings: score ? [{ source: 'TVmaze', value: score, max: 10 }] : [],
    images: showImages(show, embedded),
    seasons,
    episodes,
  });
}

export const tvmaze: MetadataProvider = {
  id: 'tvmaze',
  name: 'TVmaze',
  description:
    'Serien ohne Schlüssel: Folgen, Sendetermine, Besetzung. Texte auf Englisch.',
  needsKey: false,
  kinds: ['series'],
  provides: ['Beschreibung', 'Besetzung', 'Bewertungen', 'Bilder', 'Folgen'],
  attribution: 'Daten von TVmaze (CC BY-SA)',
  search,
  fetch: fetchShow,
};

export async function pingTvmaze(ctx: ProviderContext): Promise<boolean> {
  return (await get(ctx, `${API}/shows/1`)) !== undefined;
}
