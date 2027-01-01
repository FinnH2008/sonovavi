import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  FILTER_RESOLUTIONS,
  FILTER_STATUS,
  NotFoundError,
  ratingAge,
  type CardItem,
  type FilterOptions,
  type ItemType,
  type Page,
} from '@sonovavi/core';
import {
  rulesQuery,
  type ItemQuery,
  type SortKey,
  type Viewer,
} from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { toCards } from './cards.js';
import {
  boolSchema,
  idParam,
  idSchema,
  intSchema,
  parse,
  personVisible,
  visibleItem,
} from './http.js';
import { audioSchema, decadeSchema } from './rules.js';

const TYPES = ['movie', 'series', 'video', 'collection', 'episode'] as const;

const idList = z
  .string()
  .transform((value) => value.split(','))
  .pipe(z.array(idSchema).max(50));

const querySchema = z.object({
  type: z.enum(TYPES).optional(),
  library: idSchema.optional(),
  genre: idList.optional(),
  studio: idList.optional(),
  status: z.enum(FILTER_STATUS).optional(),
  resolution: z.enum(FILTER_RESOLUTIONS).optional(),
  audio: audioSchema.optional(),
  person: idSchema.optional(),
  collection: idSchema.optional(),
  decade: decadeSchema.optional(),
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
    ...rulesQuery({
      ...(input.library && { library: input.library }),
      ...(input.status && { status: input.status }),
      ...(input.favorite !== undefined && { favorite: input.favorite }),
      ...(input.genre && { genres: input.genre }),
      ...(input.studio && { studios: input.studio }),
      ...(input.person && { person: input.person }),
      ...(input.decade !== undefined && { decade: input.decade }),
      ...(input.resolution && { resolution: input.resolution }),
      ...(input.hdr !== undefined && { hdr: input.hdr }),
      ...(input.audio && { audio: input.audio }),
    }),
    ...(input.collection && { collectionId: input.collection }),
    ...(input.year !== undefined && { years: [input.year] }),
    ...(input.search && { search: input.search }),
    ...(input.played !== undefined && { played: input.played }),
    ...(input.uhd !== undefined && { is4k: input.uhd }),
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
  personId: string | undefined,
): FilterOptions {
  const types = type ? [type] : undefined;
  const { items } = ctx.store;
  const years = items.listYears(viewer, library, types);
  const studios = new Map<string, { ids: string[]; name: string }>();
  for (const tag of items.listTags(
    ['studio', 'network'],
    viewer,
    library,
    types,
  )) {
    const key = tag.name.toLowerCase();
    const entry = studios.get(key) ?? { ids: [], name: tag.name };
    entry.ids.push(tag.id);
    studios.set(key, entry);
  }
  const person =
    personId && personVisible(ctx, personId, viewer)
      ? items.getPerson(personId)
      : undefined;
  return {
    studios: [...studios.values()],
    audioLanguages: items.listAudioLanguages(viewer, library, types),
    ...(person && { person: { id: person.id, name: person.name } }),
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
        person: idSchema.optional(),
      }),
      request.query,
    );
    return filters(ctx, viewer, input.library, input.type, input.person);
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
