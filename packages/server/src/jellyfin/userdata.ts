/** Gesehen, Favorit, Wertung und Stelle. */
import type { UserItemDataDto } from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { NotFoundError } from '@sonovavi/core';
import {
  fromTicks,
  resumable,
  toUserData,
  UNWATCHED,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import { findListed } from './data.js';
import { timelineOf } from '../playback/parts.js';
import { bodyOf, idParam, queryOf, subjectOf, type Subject } from './http.js';
import { INTRO_ID } from './intro.js';

export function userDataFor(
  ctx: AppContext,
  who: Pick<Subject, 'viewer'>,
  id: string,
): UserItemDataDto {
  if (id === INTRO_ID) return toUserData(id, UNWATCHED);
  const item = findListed(ctx, id, who.viewer);
  if (!item) throw new NotFoundError();
  const total =
    item.type === 'series' || item.type === 'season'
      ? ctx.store.items.count(
          {
            types: ['episode'],
            ...(item.type === 'series' ? { seriesId: id } : { parentId: id }),
          },
          who.viewer,
        )
      : undefined;
  const files = ctx.store.files.ofItem(id);
  const duration = files[0]?.durationMs ?? item.runtime_ms ?? undefined;
  return toUserData(id, resumable(item, files), {
    unplayed: item.unplayed_count,
    ...(total !== undefined && { total }),
    ...(duration !== undefined && { durationMs: duration }),
  });
}

export function userDataRoutes(app: FastifyInstance, ctx: AppContext): void {
  /** Ändert etwas an einem Titel und meldet den neuen Stand. */
  const change = (
    request: FastifyRequest,
    apply: (userId: string, itemId: string) => void,
  ): UserItemDataDto => {
    const who = subjectOf(ctx, request);
    const id = idParam(request);
    // Der Vorspann merkt sich nichts.
    if (id === INTRO_ID) return userDataFor(ctx, who, id);
    if (!findListed(ctx, id, who.viewer)) throw new NotFoundError();
    apply(who.user.id, id);
    ctx.events.emit({ type: 'userdata', userId: who.user.id, itemIds: [id] });
    return userDataFor(ctx, who, id);
  };

  const route = (
    method: 'GET' | 'POST' | 'DELETE',
    urls: readonly string[],
    handler: (request: FastifyRequest) => unknown,
  ) => {
    for (const url of urls) app.route({ method, url, handler });
  };

  const played = ['/UserPlayedItems/:id', '/Users/:userId/PlayedItems/:id'];
  route('POST', played, (request) =>
    change(request, (userId, id) => {
      const at = Date.parse(queryOf(request).str('dateplayed') ?? '');
      ctx.store.watching.setPlayed(
        userId,
        id,
        true,
        Number.isNaN(at) ? undefined : at,
      );
    }),
  );
  route('DELETE', played, (request) =>
    change(request, (userId, id) => {
      ctx.store.watching.setPlayed(userId, id, false);
    }),
  );

  const favorite = [
    '/UserFavoriteItems/:id',
    '/Users/:userId/FavoriteItems/:id',
  ];
  route('POST', favorite, (request) =>
    change(request, (userId, id) => {
      ctx.store.watching.setFavorite(userId, id, true);
    }),
  );
  route('DELETE', favorite, (request) =>
    change(request, (userId, id) => {
      ctx.store.watching.setFavorite(userId, id, false);
    }),
  );

  const rating = ['/UserItems/:id/Rating', '/Users/:userId/Items/:id/Rating'];
  route('POST', rating, (request) =>
    change(request, (userId, id) => {
      const likes = queryOf(request).bool('likes');
      // Jellyfin kennt nur Daumen; bei uns sind das fünf oder ein Stern.
      ctx.store.watching.setStars(
        userId,
        id,
        likes === undefined ? null : likes ? 5 : 1,
      );
    }),
  );
  route('DELETE', rating, (request) =>
    change(request, (userId, id) => {
      ctx.store.watching.setStars(userId, id, null);
    }),
  );

  const data = ['/UserItems/:id/UserData', '/Users/:userId/Items/:id/UserData'];
  route('GET', data, (request) =>
    userDataFor(ctx, subjectOf(ctx, request), idParam(request)),
  );
  route('POST', data, (request) =>
    change(request, (userId, id) => {
      const body = bodyOf(request);
      const { watching } = ctx.store;
      if (typeof body.played === 'boolean') {
        watching.setPlayed(userId, id, body.played);
      }
      if (typeof body.isfavorite === 'boolean') {
        watching.setFavorite(userId, id, body.isfavorite);
      }
      if (typeof body.rating === 'number') {
        watching.setStars(userId, id, body.rating / 2);
      } else if (typeof body.likes === 'boolean') {
        watching.setStars(userId, id, body.likes ? 5 : 1);
      }
      const files = ctx.store.files.ofItem(id);
      const [file] = files;
      if (typeof body.playbackpositionticks === 'number' && file) {
        watching.saveProgress({
          userId,
          itemId: id,
          positionMs: fromTicks(body.playbackpositionticks),
          durationMs: timelineOf(files, file)?.durationMs ?? file.durationMs,
          final: true,
        });
      }
    }),
  );
}
