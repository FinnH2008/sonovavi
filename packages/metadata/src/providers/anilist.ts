import { UpstreamError } from '@sonovavi/core';
import { requestJson } from '../http.js';
import { rankHits, scoreHit } from '../score.js';
import type {
  FoundCredit,
  FoundImage,
  LookupInput,
  MetadataProvider,
  ProviderContext,
  SearchHit,
  TitleDetails,
} from '../types.js';
import {
  compact,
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
  type Json,
} from '../util.js';

/** Ein falscher Anime-Treffer würde eine normale Serie verfälschen. */
export const ANILIST_THRESHOLD = 0.9;

const MEDIA = `
  id idMal format status duration averageScore bannerImage genres synonyms
  title { romaji english native }
  description(asHtml: false)
  startDate { year month day }
  endDate { year month day }
  coverImage { extraLarge large }
  studios(isMain: true) { nodes { name } }
  characters(sort: [ROLE, RELEVANCE], perPage: 20) {
    edges {
      node { name { full } }
      voiceActors(language: JAPANESE) { name { full } image { large } }
    }
  }`;

async function query(
  ctx: ProviderContext,
  text: string,
  variables: Record<string, string | number>,
): Promise<Json | undefined> {
  const body = await requestJson(ctx, 'anilist', 'https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: text, variables }),
  });
  if (body === undefined) return undefined;
  const data = obj(obj(body)['data']);
  if (Object.keys(data).length === 0 && many(obj(body)['errors']).length > 0) {
    throw new UpstreamError('AniList hat die Anfrage abgelehnt.');
  }
  return data;
}

const fitsKind = (media: Json, kind: LookupInput['kind']) =>
  kind === 'movie'
    ? media['format'] === 'MOVIE'
    : ['TV', 'TV_SHORT', 'ONA', 'OVA'].includes(str(media['format']) ?? '');

function date(value: unknown): string | undefined {
  const { year, month, day } = obj(value);
  if (!positive(year) || !positive(month) || !positive(day)) return undefined;
  const pad = (part: unknown) => String(part).padStart(2, '0');
  return `${pad(year)}-${pad(month)}-${pad(day)}`;
}

/** Alle Schreibweisen zählen: Dateien heißen englisch, romaji oder japanisch. */
function titles(media: Json): string[] {
  const title = obj(media['title']);
  return strings([
    title['english'],
    title['romaji'],
    title['native'],
    ...many(media['synonyms']),
  ]);
}

function toHit(input: LookupInput, media: Json): Omit<SearchHit, 'confidence'> {
  const names = titles(media);
  const best = names
    .map((name) => ({
      name,
      score: scoreHit(input, { provider: 'anilist', id: '', title: name }),
    }))
    .sort((a, b) => b.score - a.score)[0];
  return compact({
    provider: 'anilist',
    id: str(media['id']) ?? '',
    title: str(obj(media['title'])['english']) ?? names[0] ?? '',
    // Die am besten passende Schreibweise geht so in die Bewertung ein.
    originalTitle: best?.name,
    year: positive(obj(media['startDate'])['year']),
    overview: stripHtml(media['description']),
    posterUrl: str(obj(media['coverImage'])['large']),
  });
}

async function searchMedia(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<Json[]> {
  const data = await query(
    ctx,
    `query ($search: String) { Page(perPage: 8) { media(search: $search, type: ANIME) { ${MEDIA} } } }`,
    { search: input.title },
  );
  return list(obj(data?.['Page'])['media']).filter((media) =>
    fitsKind(media, input.kind),
  );
}

async function search(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<SearchHit[]> {
  const found = await searchMedia(input, ctx);
  return rankHits(
    input,
    found.map((media) => toHit(input, media)),
  );
}

function toDetails(media: Json): TitleDetails {
  const title = obj(media['title']);
  const cover = obj(media['coverImage']);
  const premiereDate = date(media['startDate']);
  const average = positive(media['averageScore']);
  const images: FoundImage[] = [];
  const poster = str(cover['extraLarge']) ?? str(cover['large']);
  if (poster) images.push({ kind: 'poster', url: poster });
  // AniList-Banner sind sehr breit, als Hintergrund taugen sie trotzdem.
  const banner = str(media['bannerImage']);
  if (banner) {
    images.push(
      { kind: 'banner', url: banner },
      { kind: 'backdrop', url: banner },
    );
  }
  const credits = list(obj(media['characters'])['edges']).flatMap(
    (edge): FoundCredit[] => {
      const actor = list(edge['voiceActors'])[0];
      const name = str(obj(actor?.['name'])['full']);
      if (!name) return [];
      return [
        compact({
          name,
          kind: 'actor' as const,
          role: str(obj(obj(edge['node'])['name'])['full']),
          imageUrl: str(obj(actor?.['image'])['large']),
        }),
      ];
    },
  );
  const status: Record<string, TitleDetails['status']> = {
    FINISHED: media['format'] === 'MOVIE' ? 'released' : 'ended',
    RELEASING: 'running',
    NOT_YET_RELEASED: 'planned',
    CANCELLED: 'canceled',
  };
  const ids: Record<string, string> = {};
  const id = str(media['id']);
  const mal = str(media['idMal']);
  if (id) ids['anilist'] = id;
  if (mal) ids['mal'] = mal;

  return compact<TitleDetails>({
    ids,
    title: str(title['english']) ?? str(title['romaji']),
    originalTitle: str(title['native']) ?? str(title['romaji']),
    overview: stripHtml(media['description']),
    year: positive(obj(media['startDate'])['year']),
    premiereDate,
    endDate: media['format'] === 'MOVIE' ? undefined : date(media['endDate']),
    status: status[str(media['status']) ?? ''],
    runtimeMs: minutesToMs(num(media['duration'])),
    score: average === undefined ? undefined : average / 10,
    language: 'ja',
    genres: strings([...many(media['genres']), 'Anime']),
    studios: strings(
      list(obj(media['studios'])['nodes']).map((node) => node['name']),
    ),
    credits: uniqueBy(credits, (credit) => `${credit.name}:${credit.role}`),
    ratings: average ? [{ source: 'AniList', value: average, max: 100 }] : [],
    images,
  });
}

async function fetchDetails(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const id = num(input.ids['anilist']);
  if (id !== undefined) {
    const data = await query(
      ctx,
      `query ($id: Int) { Media(id: $id, type: ANIME) { ${MEDIA} } }`,
      { id },
    );
    const media = obj(data?.['Media']);
    return media['id'] === undefined ? undefined : toDetails(media);
  }
  const best = (await searchMedia(input, ctx))
    .map((media) => ({
      media,
      score: scoreHit(input, toHit(input, media)),
    }))
    .sort((a, b) => b.score - a.score)[0];
  return best && best.score >= ANILIST_THRESHOLD
    ? toDetails(best.media)
    : undefined;
}

export const anilist: MetadataProvider = {
  id: 'anilist',
  name: 'AniList',
  description:
    'Anime: Titel in drei Schreibweisen, japanische Sprecher, Studios und Banner.',
  needsKey: false,
  kinds: ['anime'],
  provides: ['Beschreibung', 'Besetzung', 'Bewertungen', 'Bilder'],
  attribution: 'Daten von AniList',
  search,
  fetch: fetchDetails,
};

export async function pingAnilist(ctx: ProviderContext): Promise<boolean> {
  const data = await query(ctx, 'query { Media(id: 1) { id } }', {});
  return data?.['Media'] !== undefined;
}
