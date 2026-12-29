import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  ratingAge,
  type CardItem,
  type FilterOptions,
  type ItemType,
  type Page,
} from '@sonovavi/core';
import type { ItemQuery, SortKey, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { toCards } from './cards.js';
import {
  boolSchema,
  idParam,
  idSchema,
  intSchema,
  parse,
  visibleItem,
} from './http.js';

const TYPES = ['movie', 'series', 'video', 'collection', 'episode'] as const;

const querySchema = z.object({
  type: z.enum(TYPES).optional(),
  library: idSchema.optional(),
  genre: idSchema.optional(),
  person: idSchema.optional(),
  collection: idSchema.optional(),
  decade: intSchema.optional(),
  year: intSchema.optional(),
  search: z.string().max(200).optional(),
  sort: z
    .enum([
      'title',
      'added',
      'released',
      'score',
      'runtime',
      'played',
      'random',
      'light',
      'tempo',
      'hue',
      'position',
    ])
    .optional(),
  desc: boolSchema.optional(),
  played: boolSchema.optional(),
  favorite: boolSchema.optional(),
  uhd: boolSchema.optional(),
  hdr: boolSchema.optional(),
  limit: intSchema.min(1).max(500).default(100),
  offset: intSchema.min(0).default(0),
});

function toQuery(input: z.output<typeof querySchema>): ItemQuery {
  const types: ItemType[] = input.type
    ? [input.type]
    : input.collection
      ? []
      : ['movie', 'series', 'video'];
  const sort: SortKey = input.sort ?? (input.collection ? 'position' : 'title');
  return {
    types,
    ...(input.library && { libraryId: input.library }),
    ...(input.genre && { genreIds: [input.genre] }),
    ...(input.person && { personIds: [input.person] }),
    ...(input.collection && { collectionId: input.collection }),
    ...(input.decade !== undefined && {
      yearFrom: input.decade,
      yearTo: input.decade + 9,
    }),
    ...(input.year !== undefined && { years: [input.year] }),
    ...(input.search && { search: input.search }),
    ...(input.played !== undefined && { played: input.played }),
    ...(input.favorite !== undefined && { favorite: input.favorite }),
    ...(input.uhd !== undefined && { is4k: input.uhd }),
    ...(input.hdr !== undefined && { isHdr: input.hdr }),
    sort: [{ key: sort, desc: input.desc ?? false }],
    limit: input.limit,
    offset: input.offset,
  };
}

function filters(
  ctx: AppContext,
  viewer: Viewer,
  library: string | undefined,
  type: ItemType | undefined,
): FilterOptions {
  const types = type ? [type] : undefined;
  const { items } = ctx.store;
  const years = items.listYears(viewer, library, types);
  return {
    genres: items
      .listTags(['genre'], viewer, library, types)
      .map(({ id, name, count }) => ({ id, name, count })),
    decades: [...new Set(years.map((year) => Math.floor(year / 10) * 10))],
    ratingLabels: items
      .listRatingLabels()
      .filter(
        (label) =>
          viewer.maxAge === null || (ratingAge(label) ?? 99) <= viewer.maxAge,
      ),
  };
}

export function itemListRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/items', (request): Page<CardItem> => {
    const { viewer } = ctx.auth.requireUser(request);
    const query = toQuery(parse(querySchema, request.query));
    return {
      items: toCards(ctx, ctx.store.items.list(query, viewer)),
      total: ctx.store.items.count(query, viewer),
    };
  });

  app.get('/api/filters', (request) => {
    const { viewer } = ctx.auth.requireUser(request);
    const input = parse(
      z.object({
        library: idSchema.optional(),
        type: z.enum(TYPES).optional(),
      }),
      request.query,
    );
    return filters(ctx, viewer, input.library, input.type);
  });

  app.get('/api/items/:id/episodes', (request): Page<CardItem> => {
    const { viewer } = ctx.auth.requireUser(request);
    const item = visibleItem(ctx, idParam(request), viewer);
    const { season } = parse(
      z.object({ season: intSchema.min(0).optional() }),
      request.query,
    );
    if (item.type !== 'series' && item.type !== 'season') {
      throw new NotFoundError('Hier gibt es keine Folgen.');
    }
    const found = ctx.store.items.list(
      {
        types: ['episode'],
        ...(item.type === 'series'
          ? { seriesId: item.id }
          : { parentId: item.id }),
        ...(season !== undefined && { seasonNumber: season }),
        sort: [{ key: 'number' }],
      },
      viewer,
    );
    return { items: toCards(ctx, found), total: found.length };
  });
}
