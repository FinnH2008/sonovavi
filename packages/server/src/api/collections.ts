import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '@sonovavi/core';
import type { Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { idParam, idSchema, parse } from './http.js';

const title = z.string().trim().min(1).max(200);
const ids = z.array(idSchema).max(1000);

export function collectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { items } = ctx.store;
  const check = (list: string[], viewer: Viewer) => {
    if (items.getMany(list, viewer).length !== new Set(list).size) {
      throw new NotFoundError('Einer der Titel fehlt.');
    }
  };
  const collection = (id: string) => {
    if (items.get(id)?.type !== 'collection') {
      throw new NotFoundError('Diese Sammlung gibt es nicht.');
    }
    return id;
  };
  const changed = (itemIds: string[], removedIds: string[] = []) =>
    ctx.events.emit({ type: 'library', itemIds, removedIds });

  app.post('/api/collections', (request) => {
    const { viewer } = ctx.auth.requireAdmin(request);
    const input = parse(
      z.object({ title, itemIds: ids.default([]) }),
      request.body,
    );
    check(input.itemIds, viewer);
    const created = ctx.store.transaction(() => {
      const row = items.create({
        type: 'collection',
        title: input.title,
        match_state: 'manual',
      });
      items.addToCollection(row.id, input.itemIds);
      return row;
    });
    changed([created.id]);
    return { id: created.id };
  });

  app.patch('/api/collections/:id', (request) => {
    const { viewer } = ctx.auth.requireAdmin(request);
    const id = collection(idParam(request));
    const input = parse(
      z.object({
        title: title.optional(),
        add: ids.default([]),
        remove: ids.default([]),
      }),
      request.body,
    );
    check(input.add, viewer);
    ctx.store.transaction(() => {
      if (input.title) {
        items.patch(id, { title: input.title, match_state: 'manual' });
      }
      items.addToCollection(id, input.add);
      items.removeFromCollection(id, input.remove);
    });
    changed([id]);
    return { ok: true };
  });

  app.delete('/api/collections/:id', (request) => {
    ctx.auth.requireAdmin(request);
    const id = collection(idParam(request));
    items.remove(id);
    changed([], [id]);
    return { ok: true };
  });
}
