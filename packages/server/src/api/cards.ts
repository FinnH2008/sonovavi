import {
  IMAGE_KINDS,
  LIGHT_SAMPLES_WALL,
  type ApiImage,
  type CardItem,
  type ImageKind,
} from '@sonovavi/core';
import type { ImageRow, ListedItem, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { badgesOf, lightSample } from './present.js';

const OVERVIEW_LIMIT = 320;

export function imageUrl(row: ImageRow): string {
  const position = row.position ? `/${row.position}` : '';
  return `/api/images/${row.item_id}/${row.kind}${position}?v=${row.tag}`;
}

export function toApiImage(row: ImageRow): ApiImage {
  return {
    url: imageUrl(row),
    ...(row.blurhash && { blurhash: row.blurhash }),
    ...(row.width && row.height && { aspect: row.width / row.height }),
  };
}

/** `items.colors` ist ein JSON-Feld oder eine Liste mit Kommas. */
export function parseColors(raw: string | null): string[] {
  return raw?.match(/#[0-9a-fA-F]{6}/g)?.slice(0, 3) ?? [];
}

function shorten(text: string): string {
  if (text.length <= OVERVIEW_LIMIT) return text;
  const cut = text.slice(0, OVERVIEW_LIMIT - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 200 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/** Folgen und Staffeln borgen sich fehlende Bilder von ihrer Serie. */
function imagesOf(
  item: ListedItem,
  images: Map<string, ImageRow[]>,
): Partial<Record<ImageKind, ApiImage>> {
  const result: Partial<Record<ImageKind, ApiImage>> = {};
  const own = images.get(item.id) ?? [];
  const inherited = item.series_id ? (images.get(item.series_id) ?? []) : [];
  for (const kind of IMAGE_KINDS) {
    const row =
      own.find((image) => image.kind === kind) ??
      inherited.find((image) => image.kind === kind);
    if (row) result[kind] = toApiImage(row);
  }
  return result;
}

export function toCards(
  ctx: AppContext,
  items: readonly ListedItem[],
): CardItem[] {
  if (items.length === 0) return [];
  const ids = items.map((item) => item.id);
  const seriesIds = items.flatMap((item) => item.series_id ?? []);
  const all = [...new Set([...ids, ...seriesIds])];
  const images = ctx.store.items.imagesFor(all);
  const tags = ctx.store.items.tagsFor(all);
  const files = ctx.store.files.ofItems(ids);
  const lights = ctx.store.files.lightsOf(ids);

  return items.map((item) => {
    const own = files.get(item.id) ?? [];
    const light = lights.get(item.id);
    const genres = (tags.get(item.id) ?? tags.get(item.series_id ?? '') ?? [])
      .filter((tag) => tag.kind === 'genre')
      .map((tag) => tag.name);
    const runtime = item.runtime_ms ?? own[0]?.durationMs;
    const endYear =
      item.status === 'running' || !item.end_date
        ? undefined
        : Number(item.end_date.slice(0, 4));
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      ...(item.year !== null && { year: item.year }),
      ...(endYear && { endYear }),
      ...(runtime && { runtimeMs: runtime }),
      ...(item.series_id && { seriesId: item.series_id }),
      ...(item.series_title && { seriesTitle: item.series_title }),
      ...(item.season_number !== null && {
        seasonNumber: item.season_number,
      }),
      ...(item.number !== null && { number: item.number }),
      ...(item.number_end !== null && { numberEnd: item.number_end }),
      ...(item.tagline && { tagline: item.tagline }),
      ...(item.overview && { overview: shorten(item.overview) }),
      genres,
      colors: parseColors(item.colors),
      ...(light && { light: lightSample(light, LIGHT_SAMPLES_WALL) }),
      images: imagesOf(item, images),
      badges: badgesOf(own),
      ...(item.rating_label && { ratingLabel: item.rating_label }),
      ...(item.score !== null && { score: item.score }),
      positionMs: item.position_ms,
      played:
        item.type === 'series' || item.type === 'season'
          ? item.unplayed_count === 0
          : item.played === 1,
      favorite: item.favorite === 1,
      ...(item.stars !== null && { stars: item.stars }),
      ...(item.unplayed_count !== null && {
        unplayedCount: item.unplayed_count,
      }),
      ...(item.child_count !== null && { childCount: item.child_count }),
      addedAt: item.added_at,
      ...(item.extra_kind && { extraKind: item.extra_kind }),
      matchState: item.match_state,
      ...(item.rules && { smart: true }),
    };
  });
}

/** Kennungen in fester Reihenfolge, nur Sichtbares. */
export function cardsById(
  ctx: AppContext,
  ids: readonly string[],
  viewer: Viewer,
): CardItem[] {
  if (ids.length === 0) return [];
  return toCards(ctx, ctx.store.items.getMany(ids, viewer));
}
