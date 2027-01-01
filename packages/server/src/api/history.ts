/** Verwaltung: Wiedergabeverlauf und Statistik aller Konten. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { HistoryEntry, HistoryStats } from '@sonovavi/core';
import type { HistoryRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { idSchema, intSchema, parse } from './http.js';

const filter = z.object({
  userId: idSchema.optional(),
  from: intSchema.min(0).optional(),
  to: intSchema.min(0).optional(),
});

function toEntry(row: HistoryRow): HistoryEntry {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    userColor: row.user_color,
    itemId: row.item_id,
    title: row.title,
    ...(row.series_title !== null && {
      seriesTitle: row.series_title,
      ...(row.season_number !== null && { season: row.season_number }),
      ...(row.number !== null && { episode: row.number }),
    }),
    startedAt: row.started_at,
    endedAt: row.ended_at,
    watchedMs: row.watched_ms,
    completed: row.completed === 1,
    client: row.client,
    device: row.device,
    method: row.method as HistoryEntry['method'],
  };
}

export function historyRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/admin/history', (request) => {
    ctx.auth.requireAdmin(request);
    const { limit, offset, ...range } = parse(
      filter.extend({
        limit: intSchema.min(1).max(200).default(50),
        offset: intSchema.min(0).default(0),
      }),
      request.query,
    );
    return ctx.store.watching.history(clean(range), limit, offset).map(toEntry);
  });

  app.get('/api/admin/history/stats', (request): HistoryStats => {
    ctx.auth.requireAdmin(request);
    const data = ctx.store.watching.historyStats(
      clean(parse(filter, request.query)),
    );
    return {
      plays: data.plays,
      watchedMs: data.watched_ms,
      accounts: data.accounts.map((a) => ({
        userId: a.user_id,
        name: a.name,
        color: a.color,
        plays: a.plays,
        watchedMs: a.watched_ms,
      })),
      titles: data.titles.map(({ watched_ms, ...title }) => ({
        ...title,
        watchedMs: watched_ms,
      })),
      days: data.days.map(({ watched_ms, ...day }) => ({
        ...day,
        watchedMs: watched_ms,
      })),
    };
  });
}

/** zod lässt fehlende Angaben als `undefined` stehen. */
const clean = (input: z.infer<typeof filter>) => ({
  ...(input.userId !== undefined && { userId: input.userId }),
  ...(input.from !== undefined && { from: input.from }),
  ...(input.to !== undefined && { to: input.to }),
});
