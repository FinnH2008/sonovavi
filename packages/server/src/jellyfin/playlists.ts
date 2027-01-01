/** Wiedergabelisten im Format der Jellyfin-Apps. Jeder sieht nur seine eigenen. */
import type {
  BaseItemDto,
  PlaylistDto,
  PlaylistUserPermissions,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { normalizeId, NotFoundError } from '@sonovavi/core';
import type { PlaylistRow, Viewer } from '@sonovavi/db';
import {
  imagesOfType,
  toFolderItem,
  toTicks,
  type MapContext,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import {
  addToPlaylist,
  createPlaylist,
  entriesOf,
  ownPlaylist,
  playlistEntries,
  removeFromPlaylist,
  reorderPlaylist,
  requirePlaylistRight,
  runtimeOf,
  type PlaylistEntry,
} from '../playlists.js';
import { mapContext, toDtos } from './data.js';
import {
  bodyOf,
  idParam,
  page,
  queryOf,
  subjectOf,
  type Subject,
} from './http.js';

/** Das erste Plakat unter den Einträgen steht für die ganze Liste. */
export function playlistImage(ctx: AppContext, entries: PlaylistEntry[]) {
  for (const { item } of entries.slice(0, 20)) {
    const id = item.series_id ?? item.id;
    const images = ctx.store.items.images(id);
    const type = item.series_id ? 'series' : item.type;
    const found = imagesOfType(images, 'Primary', type)[0];
    if (found) return found;
  }
  return undefined;
}

export function playlistFolders(
  ctx: AppContext,
  rows: readonly PlaylistRow[],
  viewer: Viewer,
): BaseItemDto[] {
  const entries = entriesOf(ctx, rows, viewer);
  return rows.map((row) => {
    const list = entries.get(row.id) ?? [];
    const image = playlistImage(ctx, list);
    const ticks = toTicks(
      runtimeOf(
        ctx,
        list.map((entry) => entry.item),
      ),
    );
    return {
      ...toFolderItem({
        id: row.id,
        name: row.name,
        serverId: ctx.serverId,
        kind: 'Playlist',
        childCount: list.length,
        ...(image && { image }),
      }),
      MediaType: 'Video',
      CanDelete: true,
      RunTimeTicks: ticks,
      CumulativeRunTimeTicks: ticks,
      DateCreated: new Date(row.created_at).toISOString(),
    };
  });
}

/** Einträge als Titel; `PlaylistItemId` unterscheidet auch Doppelte. */
export function entryDtos(
  ctx: AppContext,
  viewer: Viewer,
  entries: readonly PlaylistEntry[],
  context: MapContext,
): BaseItemDto[] {
  const dtos = toDtos(
    ctx,
    viewer,
    entries.map((entry) => entry.item),
    context,
  );
  return dtos.map((dto, index) => ({
    ...dto,
    PlaylistItemId: entries[index]?.entryId ?? '',
  }));
}

export function playlistRoutes(app: FastifyInstance, ctx: AppContext): void {
  /** Auch Administratoren kommen nicht an fremde Listen. */
  const own = (request: FastifyRequest, userId?: string): Subject => {
    const who = subjectOf(ctx, request, userId);
    if (who.user.id !== who.identity.user.id) {
      throw new NotFoundError('Diese Wiedergabeliste gibt es nicht.');
    }
    return who;
  };
  const playlist = (request: FastifyRequest) => {
    const who = own(request);
    const id = idParam(request);
    const row = ownPlaylist(ctx, id, who.viewer);
    return { who, id, row };
  };
  const strings = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string').map(normalizeId)
      : [];

  app.post('/Playlists', (request) => {
    const query = queryOf(request);
    const body = bodyOf(request);
    const who = own(
      request,
      typeof body.userid === 'string' ? body.userid : undefined,
    );
    const ids = strings(body.ids);
    const row = createPlaylist(ctx, who.viewer, {
      name:
        typeof body.name === 'string' ? body.name : (query.str('name') ?? ''),
      itemIds: ids.length ? ids : query.ids('ids'),
      strict: false,
    });
    return { Id: row.id };
  });

  app.get('/Playlists/:id', (request): PlaylistDto => {
    const { who, id } = playlist(request);
    return {
      OpenAccess: false,
      Shares: [],
      ItemIds: playlistEntries(ctx, id, who.viewer).map((e) => e.item.id),
    };
  });

  app.post('/Playlists/:id', (request, reply) => {
    const { who, id } = playlist(request);
    requirePlaylistRight(ctx, who.user.id);
    const body = bodyOf(request);
    ctx.store.transaction(() => {
      if (typeof body.name === 'string' && body.name.trim()) {
        ctx.store.playlists.rename(id, body.name.trim().slice(0, 200));
      }
      if (Array.isArray(body.ids)) {
        removeFromPlaylist(
          ctx,
          id,
          who.viewer,
          playlistEntries(ctx, id, who.viewer).map((e) => e.entryId),
        );
        addToPlaylist(ctx, id, who.viewer, strings(body.ids), false);
      }
    });
    return reply.code(204).send();
  });

  app.get('/Playlists/:id/Users', (request): PlaylistUserPermissions[] => {
    const { who } = playlist(request);
    return [{ UserId: who.user.id, CanEdit: true }];
  });
  app.get(
    '/Playlists/:id/Users/:userId',
    (request): PlaylistUserPermissions => {
      // Die Kennung im Pfad ist die gefragte Person, hier immer man selbst.
      const { who } = playlist(request);
      return { UserId: who.user.id, CanEdit: true };
    },
  );

  app.get('/Playlists/:id/Items', (request) => {
    const { who, id } = playlist(request);
    const query = queryOf(request);
    const result = page(playlistEntries(ctx, id, who.viewer), query);
    return {
      ...result,
      Items: entryDtos(
        ctx,
        who.viewer,
        result.Items,
        mapContext(ctx, who.user, query.list('fields')),
      ),
    };
  });

  app.post('/Playlists/:id/Items', (request, reply) => {
    const { who, id } = playlist(request);
    addToPlaylist(ctx, id, who.viewer, queryOf(request).ids('ids'), false);
    return reply.code(204).send();
  });

  app.delete('/Playlists/:id/Items', (request, reply) => {
    const { who, id } = playlist(request);
    removeFromPlaylist(ctx, id, who.viewer, queryOf(request).ids('entryids'));
    return reply.code(204).send();
  });

  app.post('/Playlists/:id/Items/:entryId/Move/:index', (request, reply) => {
    const { who, id } = playlist(request);
    const entryId = idParam(request, 'entryId');
    const index = Number((request.params as { index: string }).index);
    const order = playlistEntries(ctx, id, who.viewer).map((e) => e.entryId);
    const from = order.indexOf(entryId);
    if (from < 0 || !Number.isInteger(index)) throw new NotFoundError();
    order.splice(from, 1);
    order.splice(Math.max(0, index), 0, entryId);
    reorderPlaylist(ctx, id, who.viewer, order);
    return reply.code(204).send();
  });
}
