/** Archivwand, Abendprogramm, Suche und Menschen. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  lightOf,
  NotFoundError,
  paceOf,
  planEvening,
  type CreditKind,
  type EveningCandidate,
  type EveningPoint,
  type EveningSuggestion,
  type PersonDetail,
  type QuoteResult,
  type SearchResults,
  type WallItem,
} from '@sonovavi/core';
import type { ListedItem, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { cardsById, imageUrl, parseColors, toCards } from './cards.js';
import { idParam, intSchema, parse, personVisible } from './http.js';
import { lightSample, toApiTrickplay } from './present.js';

/** Filme und Videos, die schon vermessen sind, samt Bildern. */
function measured(ctx: AppContext, viewer: Viewer) {
  const items = ctx.store.items.list({ types: ['movie', 'video'] }, viewer);
  const ids = items.map((item) => item.id);
  const lights = ctx.store.files.lightsOf(ids);
  const images = ctx.store.items.imagesFor(ids);
  return items.flatMap((item) => {
    const light = lights.get(item.id);
    if (!light) return [];
    const picture = (kind: 'poster' | 'backdrop') => {
      const row = images.get(item.id)?.find((image) => image.kind === kind);
      return row && imageUrl(row);
    };
    return {
      item,
      light,
      poster: picture('poster'),
      backdrop: picture('backdrop'),
    };
  });
}

function wall(ctx: AppContext, viewer: Viewer): WallItem[] {
  return measured(ctx, viewer).map(({ item, light, poster, backdrop }) => ({
    id: item.id,
    title: item.title,
    ...(item.year !== null && { year: item.year }),
    runtimeMs: item.runtime_ms ?? 0,
    light: lightSample(light, 48),
    brightness: light.brightness,
    warmth: light.warmth,
    tempo: light.tempo,
    hue: light.hue,
    ...(item.score !== null && { score: item.score }),
    ...(poster && { poster }),
    ...(backdrop && { backdrop }),
  }));
}

function field(ctx: AppContext, viewer: Viewer): EveningPoint[] {
  return measured(ctx, viewer).map(({ item, light, poster }) => ({
    id: item.id,
    title: item.title,
    light: lightOf(light.brightness),
    pace: paceOf(light.tempo),
    runtimeMs: item.runtime_ms ?? 0,
    ...(poster && { poster }),
    color: parseColors(item.colors).at(-1) ?? '#808080',
  }));
}

/** Filme, Kurzes und die nächsten Folgen laufender Serien. */
function candidates(ctx: AppContext, viewer: Viewer): EveningCandidate[] {
  const { items, watching, files } = ctx.store;
  const films = items.list({ types: ['movie', 'video'] }, viewer);
  const episodes = watching.nextUp(viewer.userId, 12).flatMap((row) => {
    const next = items.get(row.id);
    if (!next?.series_id) return [];
    const all = items.list(
      {
        types: ['episode'],
        seriesId: next.series_id,
        played: false,
        sort: [{ key: 'number' }],
      },
      viewer,
    );
    const from = all.findIndex((episode) => episode.id === next.id);
    return from < 0 ? [] : all.slice(from, from + 4);
  });
  const all: ListedItem[] = [...films, ...episodes];
  const lights = files.lightsOf(all.map((item) => item.id));
  return all.map((item) => {
    const light = lights.get(item.id);
    return {
      id: item.id,
      kind:
        item.type === 'episode'
          ? 'episode'
          : item.type === 'video'
            ? 'short'
            : 'movie',
      durationMs: Math.max(0, (item.runtime_ms ?? 0) - item.position_ms),
      ...(light && { brightness: light.brightness, tempo: light.tempo }),
      played: item.played === 1,
      resumable: item.position_ms > 0,
      onWatchlist: item.favorite === 1,
      ...(item.score !== null && { score: item.score }),
      ...(item.series_id && { seriesId: item.series_id }),
    };
  });
}

function quotes(ctx: AppContext, q: string, viewer: Viewer): QuoteResult[] {
  const hits = ctx.store.files.searchQuotes(q, viewer, 30);
  const cards = new Map(
    cardsById(ctx, [...new Set(hits.map((h) => h.item_id))], viewer).map(
      (card) => [card.id, card],
    ),
  );
  return hits.flatMap((hit) => {
    const item = cards.get(hit.item_id);
    if (!item) return [];
    const trickplay = ctx.store.files.trickplayOf(hit.file_id);
    return {
      item,
      fileId: hit.file_id,
      startMs: hit.start_ms,
      endMs: hit.end_ms,
      text: hit.text,
      language: hit.language,
      ...(trickplay && {
        trickplay: toApiTrickplay(hit.file_id, trickplay),
      }),
    };
  });
}

function search(ctx: AppContext, q: string, viewer: Viewer): SearchResults {
  const { items } = ctx.store;
  const found = items.list(
    {
      types: ['movie', 'series', 'collection', 'video', 'episode'],
      search: q,
      limit: 40,
    },
    viewer,
  );
  const people = items.searchPeople(q, 30).flatMap((person) => {
    const count = items.count(
      { personIds: [person.id], types: ['movie', 'series', 'video'] },
      viewer,
    );
    if (!count) return [];
    return {
      id: person.id,
      name: person.name,
      ...((person.image_url ?? person.image_path) && {
        image: `/api/people/${person.id}/image`,
      }),
      count,
    };
  });
  return {
    items: toCards(ctx, found),
    people: people.slice(0, 12),
    quotes: quotes(ctx, q, viewer),
  };
}

async function person(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): Promise<PersonDetail> {
  let row = ctx.store.items.getPerson(id);
  if (!row || !personVisible(ctx, id, viewer)) throw new NotFoundError();
  if (row.refreshed_at === null) {
    // Ohne Netz zeigt die Seite eben, was schon bekannt ist.
    await ctx.library.refreshPerson(id).catch((error: unknown) => {
      ctx.log.warn({ err: error }, 'Angaben zur Person nicht geladen');
    });
    row = ctx.store.items.getPerson(id) ?? row;
  }
  const works = new Map<string, { kinds: Set<CreditKind>; role?: string }>();
  for (const credit of ctx.store.items.creditsOfPerson(id)) {
    const item = ctx.store.items.get(credit.item_id);
    const key = item?.series_id ?? credit.item_id;
    const entry = works.get(key) ?? { kinds: new Set<CreditKind>() };
    entry.kinds.add(credit.kind);
    if (credit.role) entry.role ??= credit.role;
    works.set(key, entry);
  }
  const cards = cardsById(ctx, [...works.keys()], viewer);
  return {
    id: row.id,
    name: row.name,
    ...((row.image_url ?? row.image_path) && {
      image: `/api/people/${row.id}/image`,
    }),
    ...(row.biography && { biography: row.biography }),
    ...(row.birthday && { birthday: row.birthday }),
    ...(row.deathday && { deathday: row.deathday }),
    ...(row.birthplace && { birthplace: row.birthplace }),
    works: cards
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
      .map((item) => {
        const work = works.get(item.id);
        return {
          item,
          kinds: [...(work?.kinds ?? [])],
          ...(work?.role && { role: work.role }),
        };
      }),
  };
}

const wishSchema = z.object({
  availableMs: intSchema.min(60_000).max(24 * 3_600_000),
  light: z.number().min(0).max(1).optional(),
  pace: z.number().min(0).max(1).optional(),
});

export function exploreRoutes(app: FastifyInstance, ctx: AppContext): void {
  const viewer = (request: Parameters<typeof ctx.auth.requireUser>[0]) =>
    ctx.auth.requireUser(request).viewer;

  app.get('/api/wall', (request) => wall(ctx, viewer(request)));
  app.get('/api/evening/field', (request) => field(ctx, viewer(request)));
  app.post('/api/evening', (request): EveningSuggestion[] => {
    const who = viewer(request);
    const input = parse(wishSchema, request.body);
    const wish = {
      availableMs: input.availableMs,
      ...(input.light !== undefined && { light: input.light }),
      ...(input.pace !== undefined && { pace: input.pace }),
    };
    return planEvening(candidates(ctx, who), wish).map(
      ({ itemIds, ...rest }) => ({
        items: cardsById(ctx, itemIds, who),
        ...rest,
      }),
    );
  });
  app.get('/api/search', (request) => {
    const who = viewer(request);
    const { q } = parse(
      z.object({ q: z.string().trim().max(200).default('') }),
      request.query,
    );
    if (!q) return { items: [], people: [], quotes: [] };
    return search(ctx, q, who);
  });
  app.get('/api/people/:id', (request) =>
    person(ctx, idParam(request), viewer(request)),
  );
}
