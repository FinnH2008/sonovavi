/** Verwaltung: Bibliotheken, Neu-Einlesen und Sammlungen. */
import type { VirtualFolderInfo } from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { NotFoundError, ValidationError } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { EVERYTHING } from '../scan/sync.js';
import { libraryFolder, visibleLibraries } from './data.js';
import { identityOf, idParam, queryOf } from './http.js';

const VIRTUAL_TYPES = {
  movies: 'movies',
  shows: 'tvshows',
  videos: 'homevideos',
} as const;

export function manageRoutes(app: FastifyInstance, ctx: AppContext): void {
  const admin = { config: { access: 'admin' as const } };

  app.get('/Library/MediaFolders', (request) => {
    const { viewer } = identityOf(ctx, request);
    const items = visibleLibraries(ctx, viewer).map((library) =>
      libraryFolder(ctx, library, viewer),
    );
    return { Items: items, TotalRecordCount: items.length, StartIndex: 0 };
  });
  app.get('/Library/VirtualFolders', admin, (): VirtualFolderInfo[] =>
    visibleLibraries(ctx, EVERYTHING).map((library) => ({
      Name: library.name,
      Locations: library.paths,
      CollectionType: VIRTUAL_TYPES[library.kind as keyof typeof VIRTUAL_TYPES],
      ItemId: library.id,
    })),
  );

  app.post('/Library/Refresh', admin, (request, reply) => {
    void ctx.library
      .scan()
      .catch((error: unknown) =>
        request.log.error({ err: error }, 'Einlesen fehlgeschlagen'),
      );
    return reply.code(204).send();
  });
  app.post('/Items/:id/Refresh', admin, (request, reply) => {
    const id = idParam(request);
    const known = ctx.store.libraries.get(id);
    if (!known && !ctx.store.items.get(id)) throw new NotFoundError();
    const replaceImages = queryOf(request).bool('replaceallimages') === true;
    const job = known
      ? ctx.library.scan(id)
      : ctx.library.refresh(id, { replaceImages });
    void Promise.resolve(job).catch((error: unknown) =>
      request.log.error({ err: error }, 'Auffrischen fehlgeschlagen'),
    );
    return reply.code(204).send();
  });

  // Sammlungen ------------------------------------------------------------------
  const collection = (request: FastifyRequest) => {
    const found = ctx.store.items.get(idParam(request));
    if (found?.type !== 'collection') {
      throw new NotFoundError('Diese Sammlung gibt es nicht.');
    }
    return found;
  };
  /** Schlaue Sammlungen füllen sich selbst. */
  const handmade = (request: FastifyRequest) => {
    const found = collection(request);
    if (found.rules) {
      throw new ValidationError(
        'Eine schlaue Sammlung füllt sich selbst aus ihren Regeln.',
      );
    }
    return found;
  };
  const existing = (ids: readonly string[]) =>
    ids.filter((id) => ctx.store.items.get(id));
  const changed = (id: string) =>
    ctx.events.emit({ type: 'library', itemIds: [id], removedIds: [] });

  app.post('/Collections', admin, (request) => {
    const query = queryOf(request);
    const name = query.str('name')?.trim();
    if (!name) throw new ValidationError('Die Sammlung braucht einen Namen.');
    const created = ctx.store.items.create({
      type: 'collection',
      title: name,
      match_state: 'manual',
    });
    ctx.store.items.addToCollection(created.id, existing(query.ids('ids')));
    changed(created.id);
    return { Id: created.id };
  });
  app.post('/Collections/:id/Items', admin, (request, reply) => {
    const { id } = handmade(request);
    ctx.store.items.addToCollection(id, existing(queryOf(request).ids('ids')));
    changed(id);
    return reply.code(204).send();
  });
  app.delete('/Collections/:id/Items', admin, (request, reply) => {
    const { id } = handmade(request);
    ctx.store.items.removeFromCollection(id, queryOf(request).ids('ids'));
    changed(id);
    return reply.code(204).send();
  });
}
