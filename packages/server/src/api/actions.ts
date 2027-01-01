/** Aktionen je Titel: Merken, Bewerten, Bearbeiten, Zuordnen. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  IMAGE_KINDS,
  NotFoundError,
  ratingAge,
  sortTitle,
  ValidationError,
} from '@sonovavi/core';
import type { ItemPatch } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { buildDetail } from './detail.js';
import { idParam, intSchema, parse, visibleItem } from './http.js';

const segmentsSchema = z.object({
  fileId: z.string().optional(),
  segments: z
    .array(
      z
        .object({
          kind: z.enum(['intro', 'outro', 'recap', 'preview']),
          startMs: intSchema.min(0),
          endMs: intSchema.min(0),
        })
        .refine((s) => s.endMs > s.startMs),
    )
    .max(4),
});

const text = (max: number) => z.string().trim().max(max).nullable();

const metadataSchema = z.object({
  title: z.string().trim().min(1).max(300),
  sortTitle: z.string().trim().max(300).nullable(),
  originalTitle: text(300),
  tagline: text(500),
  overview: text(8000),
  year: intSchema.min(1870).max(2200).nullable(),
  premiereDate: text(10),
  endDate: text(10),
  ratingLabel: text(20),
  score: z.number().min(0).max(10).nullable(),
  trailerUrl: z.url({ protocol: /^https?$/ }).nullable(),
  number: intSchema.min(0).nullable(),
  seasonNumber: intSchema.min(0).nullable(),
  genres: z.array(z.string().trim().min(1).max(60)).max(20),
  studios: z.array(z.string().trim().min(1).max(100)).max(20),
});

export const editSchema = metadataSchema
  .partial()
  .extend({ locked: z.array(z.string().max(40)).max(60).optional() });

/** Feldname im Vertrag → Spalte. */
const COLUMNS = {
  title: 'title',
  sortTitle: 'sort_title',
  originalTitle: 'original_title',
  tagline: 'tagline',
  overview: 'overview',
  year: 'year',
  premiereDate: 'premiere_date',
  endDate: 'end_date',
  ratingLabel: 'rating_label',
  score: 'score',
  trailerUrl: 'trailer_url',
  number: 'number',
  seasonNumber: 'season_number',
} as const;

export function edit(
  ctx: AppContext,
  id: string,
  input: z.output<typeof editSchema>,
) {
  const patch: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(COLUMNS)) {
    const value = input[field as keyof typeof COLUMNS];
    if (value !== undefined) patch[column] = value;
  }
  if (input.title !== undefined && input.sortTitle === undefined) {
    patch.sort_title = sortTitle(input.title);
  }
  if (input.sortTitle === null) delete patch.sort_title;
  if (input.ratingLabel !== undefined) {
    patch.rating_age = ratingAge(input.ratingLabel) ?? null;
  }
  const item = ctx.store.items.get(id);
  if (!item) throw new NotFoundError();
  // Von Hand Geändertes bleibt beim nächsten Abgleich erhalten.
  const locked = new Set(input.locked ?? (JSON.parse(item.locked) as string[]));
  if (input.locked === undefined) {
    for (const field of Object.keys(input)) locked.add(field);
  }
  patch.locked = JSON.stringify([...locked]);
  ctx.store.transaction(() => {
    ctx.store.items.patch(id, patch as ItemPatch);
    if (input.genres) ctx.store.items.setTags(id, 'genre', input.genres);
    if (input.studios) ctx.store.items.setTags(id, 'studio', input.studios);
  });
}

export function actionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const own = (request: FastifyRequest) => {
    const identity = ctx.auth.requireUser(request);
    const item = visibleItem(ctx, idParam(request), identity.viewer);
    return { ...identity, item };
  };
  const admin = (request: FastifyRequest) => {
    ctx.auth.requireAdmin(request);
    return own(request);
  };
  const changed = (userId: string, itemIds: string[]) =>
    ctx.events.emit({ type: 'userdata', userId, itemIds });
  const library = (itemId: string) =>
    ctx.events.emit({ type: 'library', itemIds: [itemId], removedIds: [] });
  const detail = (request: FastifyRequest) => {
    const { item, viewer, user } = own(request);
    return buildDetail(ctx, item, viewer, user.is_admin === 1);
  };

  app.put('/api/items/:id/played', (request) => {
    const { item, user } = own(request);
    const { played } = parse(z.object({ played: z.boolean() }), request.body);
    ctx.store.watching.setPlayed(user.id, item.id, played);
    changed(user.id, [item.id]);
    return { ok: true };
  });

  app.put('/api/items/:id/favorite', (request) => {
    const { item, user } = own(request);
    const { favorite } = parse(
      z.object({ favorite: z.boolean() }),
      request.body,
    );
    ctx.store.watching.setFavorite(user.id, item.id, favorite);
    changed(user.id, [item.id]);
    return { ok: true };
  });

  app.put('/api/items/:id/stars', (request) => {
    const { item, user } = own(request);
    const { stars } = parse(
      z.object({
        stars: z.number().min(0.5).max(5).multipleOf(0.5).nullable(),
      }),
      request.body,
    );
    ctx.store.watching.setStars(user.id, item.id, stars);
    changed(user.id, [item.id]);
    return { ok: true };
  });

  app.put('/api/items/:id/tracks', (request) => {
    const { item, user } = own(request);
    const input = parse(
      z.object({
        audioIndex: intSchema.nullable().default(null),
        subtitleIndex: intSchema.nullable().default(null),
      }),
      request.body,
    );
    ctx.store.watching.setTracks(
      user.id,
      item.id,
      input.audioIndex,
      input.subtitleIndex,
    );
    return { ok: true };
  });

  app.delete('/api/items/:id/progress', (request) => {
    const { item, user } = own(request);
    ctx.store.watching.saveProgress({
      userId: user.id,
      itemId: item.id,
      positionMs: 0,
      durationMs: item.runtime_ms ?? 0,
      final: true,
    });
    changed(user.id, [item.id]);
    return { ok: true };
  });

  app.delete('/api/items/:id/continue', (request) => {
    const { item, user } = own(request);
    ctx.store.watching.hideFromContinue(user.id, item.id);
    changed(user.id, [item.id]);
    return { ok: true };
  });

  app.put('/api/items/:id/segments', (request) => {
    const { item } = admin(request);
    const input = parse(segmentsSchema, request.body);
    const files = ctx.store.files.ofItem(item.id);
    const file = input.fileId
      ? files.find((entry) => entry.id === input.fileId)
      : files[0];
    if (!file) throw new NotFoundError('Zu diesem Titel gibt es keine Datei.');
    // Die Liste ist vollständig: Was fehlt, wird entfernt.
    ctx.store.transaction(() => {
      for (const kind of ['intro', 'outro', 'recap', 'preview'] as const) {
        ctx.store.files.removeSegment(file.id, kind);
      }
      for (const s of input.segments) {
        ctx.store.files.setSegment(
          file.id,
          s.kind,
          s.startMs,
          s.endMs,
          'manual',
        );
      }
    });
    return { ok: true };
  });

  app.put('/api/items/:id', (request) => {
    const { item } = admin(request);
    edit(ctx, item.id, parse(editSchema, request.body));
    library(item.id);
    return detail(request);
  });

  app.post('/api/items/:id/refresh', async (request) => {
    const { item } = admin(request);
    const input = parse(
      z.object({ replaceImages: z.boolean().default(false) }),
      request.body,
    );
    await ctx.library.refresh(item.id, input);
    library(item.id);
    return { ok: true };
  });

  app.get('/api/items/:id/match', (request) => {
    const { item } = admin(request);
    const query = parse(
      z.object({
        title: z.string().max(300).optional(),
        year: intSchema.optional(),
      }),
      request.query,
    );
    return ctx.library.searchMatches(item.id, {
      ...(query.title && { title: query.title }),
      ...(query.year && { year: query.year }),
    });
  });

  app.post('/api/items/:id/match', async (request) => {
    const { item } = admin(request);
    const input = parse(
      z.object({ provider: z.string().min(1), providerId: z.string().min(1) }),
      request.body,
    );
    await ctx.library.applyMatch(item.id, input);
    library(item.id);
    return { ok: true };
  });

  app.get('/api/items/:id/artwork', (request) =>
    ctx.library.searchArtwork(admin(request).item.id),
  );

  app.post('/api/items/:id/artwork', async (request) => {
    const { item } = admin(request);
    const input = parse(
      z.object({
        kind: z.enum(IMAGE_KINDS),
        url: z.string().min(1).max(2000),
        provider: z.string().max(40).default('manual'),
        position: intSchema.min(0).max(20).default(0),
      }),
      request.body,
    );
    // Lokale Pfade nur, wenn die Suche sie selbst angeboten hat.
    const allowed =
      /^https?:\/\//.test(input.url) ||
      (await ctx.library.searchArtwork(item.id)).some(
        (found) => found.url === input.url,
      );
    if (!allowed) throw new ValidationError('Diese Bildadresse geht nicht.');
    const image = await ctx.images.import(
      item.id,
      input.kind,
      { url: input.url, provider: input.provider },
      input.position,
    );
    if (!image) throw new NotFoundError('Das Bild ließ sich nicht laden.');
    if (input.kind === 'poster' || input.kind === 'backdrop') {
      await ctx.images.updateColors(item.id);
    }
    library(item.id);
    return { ok: true };
  });

  app.post('/api/items/:id/reanalyze', (request) => {
    const { item } = admin(request);
    ctx.library.reanalyze(item.id);
    return { ok: true };
  });
}
