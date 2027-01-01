import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { PlaylistDetail, PlaylistSummary } from '@sonovavi/core';
import type { PlaylistRow, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import {
  addToPlaylist,
  createPlaylist,
  editablePlaylist,
  entriesOf,
  ownPlaylist,
  PLAYLIST_LIMITS,
  removeFromPlaylist,
  reorderPlaylist,
  runtimeOf,
} from '../playlists.js';
import { toCards } from './cards.js';
import { idParam, idSchema, parse } from './http.js';

const name = z.string().trim().min(1).max(PLAYLIST_LIMITS.name);
const itemIds = z.array(idSchema).max(1000);

export function playlistRoutes(app: FastifyInstance, ctx: AppContext): void {
  const summaries = (
    rows: readonly PlaylistRow[],
    viewer: Viewer,
  ): PlaylistSummary[] => {
    const entries = entriesOf(ctx, rows, viewer);
    return rows.map((row) => {
      const items = (entries.get(row.id) ?? []).map((entry) => entry.item);
      const distinct = [...new Map(items.map((i) => [i.id, i])).values()];
      return {
        id: row.id,
        name: row.name,
        count: items.length,
        runtimeMs: runtimeOf(ctx, items),
        covers: toCards(ctx, distinct.slice(0, 4)),
      };
    });
  };

  const detail = (id: string, viewer: Viewer): PlaylistDetail => {
    const row = ownPlaylist(ctx, id, viewer);
    const entries = entriesOf(ctx, [row], viewer).get(row.id) ?? [];
    const items = entries.map((entry) => entry.item);
    const cards = toCards(ctx, items);
    return {
      id: row.id,
      name: row.name,
      runtimeMs: runtimeOf(ctx, items),
      entries: entries.flatMap(({ entryId }, index) => {
        const item = cards[index];
        return item ? [{ entryId, item }] : [];
      }),
    };
  };

  const who = (request: FastifyRequest) => ctx.auth.requireUser(request).viewer;

  app.get('/api/playlists', (request) => {
    const viewer = who(request);
    return summaries(ctx.store.playlists.list(viewer.userId), viewer);
  });

  app.post('/api/playlists', (request) => {
    const viewer = who(request);
    const input = parse(
      z.object({ name, itemIds: itemIds.default([]) }),
      request.body,
    );
    const row = createPlaylist(ctx, viewer, { ...input, strict: true });
    return summaries([row], viewer)[0];
  });

  app.get('/api/playlists/:id', (request) =>
    detail(idParam(request), who(request)),
  );

  app.patch('/api/playlists/:id', (request) => {
    const viewer = who(request);
    const id = idParam(request);
    editablePlaylist(ctx, id, viewer);
    const input = parse(
      z.object({
        name: name.optional(),
        order: z.array(idSchema).max(PLAYLIST_LIMITS.entries).optional(),
      }),
      request.body,
    );
    ctx.store.transaction(() => {
      if (input.name) ctx.store.playlists.rename(id, input.name);
      if (input.order) reorderPlaylist(ctx, id, viewer, input.order);
    });
    return detail(id, viewer);
  });

  app.delete('/api/playlists/:id', (request, reply) => {
    const id = idParam(request);
    editablePlaylist(ctx, id, who(request));
    ctx.store.playlists.remove(id);
    return reply.code(204).send();
  });

  app.post('/api/playlists/:id/entries', (request) => {
    const viewer = who(request);
    const id = idParam(request);
    ownPlaylist(ctx, id, viewer);
    const input = parse(z.object({ itemIds }), request.body);
    addToPlaylist(ctx, id, viewer, input.itemIds, true);
    return detail(id, viewer);
  });

  app.delete('/api/playlists/:id/entries/:entryId', (request) => {
    const viewer = who(request);
    const id = idParam(request);
    removeFromPlaylist(ctx, id, viewer, [idParam(request, 'entryId')]);
    return detail(id, viewer);
  });
}
