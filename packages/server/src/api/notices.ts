/** Hinweise auf neue Folgen, je Konto. */
import type { FastifyInstance } from 'fastify';
import type { ApiNotices } from '@sonovavi/core';
import type { Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { toCards } from './cards.js';
import { idParam } from './http.js';

/** Alter und Bibliotheken gelten beim Lesen, also auch nach Änderungen. */
function noticesOf(ctx: AppContext, viewer: Viewer): ApiNotices {
  const rows = new Map(
    ctx.store.notices.ofUser(viewer.userId).map((row) => [row.item_id, row]),
  );
  const episodes = rows.size
    ? ctx.store.items.list(
        {
          ids: [...rows.keys()],
          types: ['episode'],
          played: false,
          sort: [{ key: 'number' }],
        },
        viewer,
      )
    : [];
  const bySeries = new Map<string, typeof episodes>();
  for (const episode of episodes) {
    const id = episode.series_id ?? '';
    bySeries.set(id, [...(bySeries.get(id) ?? []), episode]);
  }
  const series = ctx.store.items.list(
    { ids: [...bySeries.keys()], types: ['series'] },
    viewer,
  );
  const items = toCards(ctx, series)
    .map((card) => {
      const own = bySeries.get(card.id) ?? [];
      const found = own.flatMap((episode) => rows.get(episode.id) ?? []);
      return {
        series: card,
        episodes: toCards(ctx, own),
        unread: found.some((row) => row.read_at === null),
        createdAt: Math.max(...found.map((row) => row.created_at)),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
  return { unread: items.filter((item) => item.unread).length, items };
}

export function noticeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { notices } = ctx.store;
  /** Andere Fenster desselben Kontos ziehen nach. */
  const changed = (userId: string) => {
    ctx.events.emit({ type: 'userdata', userId, itemIds: [] });
    return { ok: true };
  };

  app.get('/api/notices', (request) =>
    noticesOf(ctx, ctx.auth.requireUser(request).viewer),
  );

  app.post('/api/notices/read', (request) => {
    const { user } = ctx.auth.requireUser(request);
    notices.markRead(user.id);
    return changed(user.id);
  });

  app.delete('/api/notices', (request) => {
    const { user } = ctx.auth.requireUser(request);
    notices.dismiss(user.id);
    return changed(user.id);
  });

  app.delete('/api/notices/:seriesId', (request) => {
    const { user } = ctx.auth.requireUser(request);
    notices.dismiss(user.id, idParam(request, 'seriesId'));
    return changed(user.id);
  });
}
