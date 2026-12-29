/** Filmtagebuch mit Auswertung und Export. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  type DiaryEntry,
  type DiaryStats,
} from '@sonovavi/core';
import type { Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { cardsById } from './cards.js';
import { idParam, intSchema, parse } from './http.js';

function entries(
  ctx: AppContext,
  viewer: Viewer,
  limit: number,
  offset: number,
): DiaryEntry[] {
  const plays = ctx.store.watching.diary(viewer.userId, limit, offset);
  const cards = new Map(
    cardsById(ctx, [...new Set(plays.map((p) => p.item_id))], viewer).map(
      (card) => [card.id, card],
    ),
  );
  return plays.flatMap((play) => {
    const item = cards.get(play.item_id);
    if (!item) return [];
    return {
      id: play.id,
      item,
      startedAt: play.started_at,
      endedAt: play.ended_at,
      client: play.client,
      device: play.device,
      ...(play.note && { note: play.note }),
    };
  });
}

function stats(ctx: AppContext, userId: string, year: number): DiaryStats {
  const from = new Date(year, 0, 1).getTime();
  const to = new Date(year + 1, 0, 1).getTime() - 1;
  const data = ctx.store.watching.stats(userId, from, to);
  return {
    count: data.count,
    watchedMs: data.watched_ms,
    months: data.months.map((m) => ({
      month: m.month,
      count: m.count,
      watchedMs: m.watched_ms,
    })),
    genres: data.genres,
    people: data.people.map((person) => {
      const row = ctx.store.items.getPerson(person.id);
      return {
        ...person,
        ...((row?.image_url ?? row?.image_path) && {
          image: `/api/people/${person.id}/image`,
        }),
      };
    }),
    years: ctx.store.watching.playYears(userId),
  };
}

const cell = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** Importformat von Letterboxd; dort gibt es nur Filme. */
function exportCsv(ctx: AppContext, viewer: Viewer): string {
  const plays = ctx.store.watching.diary(viewer.userId, -1).reverse();
  const items = new Map(
    ctx.store.items
      .getMany([...new Set(plays.map((p) => p.item_id))], viewer)
      .map((item) => [item.id, item]),
  );
  const seen = new Set<string>();
  const lines = ['tmdbID,imdbID,Title,Year,Rating10,WatchedDate,Rewatch'];
  for (const play of plays) {
    const item = items.get(play.item_id);
    if (item?.type !== 'movie') continue;
    const ids = ctx.store.items.providerIds(item.id);
    lines.push(
      [
        ids.tmdb ?? '',
        ids.imdb ?? '',
        item.title,
        item.year === null ? '' : String(item.year),
        item.stars === null ? '' : String(item.stars * 2),
        new Date(play.ended_at).toLocaleDateString('sv'),
        String(seen.has(item.id)),
      ]
        .map(cell)
        .join(','),
    );
    seen.add(item.id);
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function diaryRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/diary', (request) => {
    const { viewer } = ctx.auth.requireUser(request);
    const query = parse(
      z.object({
        limit: intSchema.min(1).max(200).default(50),
        offset: intSchema.min(0).default(0),
      }),
      request.query,
    );
    return entries(ctx, viewer, query.limit, query.offset);
  });

  app.get('/api/diary/stats', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const { year } = parse(
      z.object({
        year: intSchema.min(1970).max(2200).default(new Date().getFullYear()),
      }),
      request.query,
    );
    return stats(ctx, user.id, year);
  });

  app.get('/api/diary/export.csv', (request, reply) => {
    const { viewer } = ctx.auth.requireUser(request);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="filmtagebuch.csv"')
      .send(exportCsv(ctx, viewer));
  });

  app.patch('/api/diary/:id', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const { note } = parse(
      z.object({ note: z.string().trim().max(2000).nullable() }),
      request.body,
    );
    if (!ctx.store.watching.setNote(idParam(request), user.id, note || null)) {
      throw new NotFoundError();
    }
    return { ok: true };
  });

  app.delete('/api/diary/:id', (request) => {
    const { user } = ctx.auth.requireUser(request);
    if (!ctx.store.watching.removePlay(idParam(request), user.id)) {
      throw new NotFoundError();
    }
    return { ok: true };
  });
}
