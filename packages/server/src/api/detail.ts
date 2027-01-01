import type { FastifyInstance } from 'fastify';
import {
  lookSimilarity,
  NotFoundError,
  type ApiCredit,
  type FilterRules,
  type ItemDetail,
  type ItemFacts,
  type ItemType,
} from '@sonovavi/core';
import type { ItemRow, ListedItem, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { toCards } from './cards.js';
import { idParam, visibleItem } from './http.js';
import {
  toApiFile,
  toApiLight,
  toApiSegment,
  toApiTimeline,
  toApiTrickplay,
} from './present.js';
import { timelineOf } from '../playback/parts.js';

const PLAYABLE: readonly ItemType[] = ['movie', 'video', 'episode', 'extra'];

export function timecode(ms: number): string {
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

const episodeCode = (item: ListedItem) =>
  `S${item.season_number ?? 0} F${item.number ?? 0}`;

/** Was „Abspielen“ startet: Angefangenes, sonst das Nächste, sonst den Anfang. */
export function playTarget(
  ctx: AppContext,
  item: ListedItem,
  viewer: Viewer,
): ItemDetail['playTarget'] {
  const { items, watching } = ctx.store;
  let target: ListedItem | undefined;
  if (PLAYABLE.includes(item.type)) {
    target = item;
  } else if (item.type === 'series' || item.type === 'season') {
    const scope =
      item.type === 'series' ? { seriesId: item.id } : { parentId: item.id };
    const episodes = items.list(
      { types: ['episode'], ...scope, sort: [{ key: 'number' }] },
      viewer,
    );
    const started = episodes
      .filter((episode) => episode.position_ms > 0)
      .sort((a, b) => (b.last_played_at ?? 0) - (a.last_played_at ?? 0))[0];
    const nextId =
      item.type === 'series'
        ? watching.nextUp(viewer.userId, 1, item.id)[0]?.id
        : undefined;
    target =
      started ??
      episodes.find((episode) => episode.id === nextId) ??
      episodes.find(
        (episode) => !episode.played && episode.season_number !== 0,
      ) ??
      episodes.find((episode) => episode.season_number !== 0) ??
      episodes[0];
  } else {
    const parts = items.list(
      { collectionId: item.id, sort: [{ key: 'position' }] },
      viewer,
    );
    target = parts.find((part) => !part.played) ?? parts[0];
  }
  if (!target) return undefined;
  const position = target.position_ms;
  const label =
    position > 0
      ? `Weiterschauen ab ${timecode(position)}`
      : target.type === 'episode' && target.id !== item.id
        ? `${episodeCode(target)} abspielen`
        : 'Abspielen';
  return { id: target.id, label, positionMs: position };
}

function creditsOf(ctx: AppContext, itemId: string): ApiCredit[] {
  return ctx.store.items.creditsOf(itemId).map((credit) => ({
    personId: credit.person_id,
    name: credit.name,
    kind: credit.kind,
    ...(credit.role && { role: credit.role }),
    ...((credit.image_url ?? credit.image_path) && {
      image: `/api/people/${credit.person_id}/image`,
    }),
  }));
}

function looksLike(
  ctx: AppContext,
  fileId: string | undefined,
  item: ItemRow,
  viewer: Viewer,
): ItemDetail['looksLike'] {
  const row = fileId ? ctx.store.files.light(fileId) : undefined;
  if (!row) return [];
  const look = JSON.parse(row.vector) as number[];
  const ranked = ctx.store.files
    .allVectors()
    .filter((entry) => entry.item_id !== item.id)
    .map((entry) => ({
      id: entry.item_id,
      similarity: lookSimilarity(look, JSON.parse(entry.vector) as number[]),
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 40);
  const scores = new Map(ranked.map((e) => [e.id, e.similarity]));
  const found = ctx.store.items.getMany(
    ranked.map((e) => e.id),
    viewer,
  );
  return toCards(ctx, found.slice(0, 12)).map((card) => ({
    item: card,
    similarity: scores.get(card.id) ?? 0,
  }));
}

export function buildDetail(
  ctx: AppContext,
  item: ListedItem,
  viewer: Viewer,
  isAdmin: boolean,
): ItemDetail {
  const { items, files } = ctx.store;
  const [card] = toCards(ctx, [item]);
  if (!card) throw new NotFoundError();
  const own = files.ofItem(item.id);
  const first = own[0];
  const light = first && files.light(first.id);
  const trickplay = first && files.trickplayOf(first.id);
  const timeline = first && timelineOf(own, first);
  const merged = timeline && toApiTimeline(files, timeline);
  const tags = items.tagsOf(item.id);
  const named = (kind: string) =>
    tags.filter((tag) => tag.kind === kind).map((tag) => tag.name);
  const children = (query: Parameters<typeof items.list>[0]) =>
    toCards(ctx, items.list(query, viewer));
  const target = playTarget(ctx, item, viewer);
  const lookFile = first?.id ?? (target && files.ofItem(target.id)[0]?.id);

  return {
    ...card,
    ...(item.rules && { rules: JSON.parse(item.rules) as FilterRules }),
    ...(item.overview && { overview: item.overview }),
    ...(item.original_title && { originalTitle: item.original_title }),
    ...(item.premiere_date && { premiereDate: item.premiere_date }),
    ...(item.end_date && { endDate: item.end_date }),
    ...(item.status && { status: item.status }),
    ...(item.country && { country: item.country }),
    ...(item.language && { language: item.language }),
    ...(item.awards && { awards: item.awards }),
    ...(item.homepage && { homepage: item.homepage }),
    ...(item.trailer_url && { trailerUrl: item.trailer_url }),
    genreRefs: tags
      .filter((tag) => tag.kind === 'genre')
      .map(({ id, name }) => ({ id, name })),
    studios: named('studio'),
    networks: named('network'),
    ratings: items.ratings(item.id),
    ...(item.facts && { facts: JSON.parse(item.facts) as ItemFacts }),
    credits: creditsOf(ctx, item.id),
    ...(isAdmin && { sortTitle: item.sort_title }),
    files: own.map((file) => ({
      ...toApiFile(file, isAdmin),
      ...(isAdmin && { segments: files.segments(file.id).map(toApiSegment) }),
    })),
    chapters: first?.chapters ?? [],
    segments: first ? files.segments(first.id).map(toApiSegment) : [],
    ...(!timeline && light && { lightTrack: toApiLight(light) }),
    ...(first &&
      trickplay && { trickplay: toApiTrickplay(first.id, trickplay) }),
    ...(timeline && { ...merged, timelineMs: timeline.durationMs }),
    seasons:
      item.type === 'series'
        ? children({
            types: ['season'],
            parentId: item.id,
            sort: [{ key: 'number' }],
          })
        : [],
    extras: children({ types: ['extra'], parentId: item.id }),
    collections: items.collectionsOf(item.id).flatMap((id) => {
      const collection = items.getListed(id, viewer);
      if (!collection) return [];
      return {
        id,
        title: collection.title,
        items: children({ collectionId: id, sort: [{ key: 'position' }] }),
      };
    }),
    looksLike:
      item.type === 'movie' || item.type === 'video'
        ? looksLike(ctx, lookFile, item, viewer)
        : [],
    similar: toCards(
      ctx,
      items.getMany(items.similarIds(item.id, 40), viewer).slice(0, 14),
    ),
    ...(target && { playTarget: target }),
    sources: JSON.parse(item.sources) as Record<string, string>,
    locked: JSON.parse(item.locked) as string[],
    providerIds: items.providerIds(item.id),
  };
}

export function detailRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/items/:id', (request) => {
    const { viewer, user } = ctx.auth.requireUser(request);
    const item = visibleItem(ctx, idParam(request), viewer);
    return buildDetail(ctx, item, viewer, user.is_admin === 1);
  });
}
