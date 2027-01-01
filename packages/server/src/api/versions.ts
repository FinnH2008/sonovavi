/** Vorab umgewandelte Fassungen: verwalten und abspielen. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  ValidationError,
  type ApiVersion,
  type ApiVersions,
  type ApiVersionsQueued,
} from '@sonovavi/core';
import type { ItemQuery, VersionRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { isRemote } from '../network.js';
import { idParam, idSchema, parse, visibleFile, visibleItem } from './http.js';
import { offlineProgress, progressSchema } from './offline.js';
import { requireWithinLimit, sendRanged } from './stream.js';

const createSchema = z.object({
  itemId: idSchema.optional(),
  libraryId: idSchema.optional(),
  profile: z.enum(['1080p', '720p']),
});

export function versionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const describe = (row: VersionRow): ApiVersion | undefined => {
    const file = ctx.store.files.get(row.file_id);
    const item = file && ctx.store.items.get(file.itemId);
    if (!file || !item) return undefined;
    const series = item.series_id
      ? ctx.store.items.get(item.series_id)?.title
      : undefined;
    const episode =
      item.type === 'episode' && item.number !== null
        ? `S${String(item.season_number ?? 1)} F${String(item.number)}`
        : undefined;
    return {
      id: row.id,
      itemId: item.id,
      title: [
        series,
        episode,
        item.title,
        file.part === null ? undefined : `Teil ${String(file.part)}`,
      ]
        .filter(Boolean)
        .join(' · '),
      profile: row.profile,
      status: row.status,
      progress: row.progress,
      size: row.status === 'done' ? row.size : row.estimate,
      ...(row.error && { error: row.error }),
    };
  };

  app.get('/api/admin/versions', async (request): Promise<ApiVersions> => {
    ctx.auth.requireAdmin(request);
    const versions = ctx.store.versions
      .list()
      .flatMap((row) => describe(row) ?? []);
    return {
      versions,
      usedBytes: versions
        .filter((version) => version.status === 'done')
        .reduce((sum, version) => sum + version.size, 0),
      freeBytes: await ctx.versions.freeBytes(),
    };
  });

  app.post(
    '/api/admin/versions',
    async (request): Promise<ApiVersionsQueued> => {
      const { viewer } = ctx.auth.requireAdmin(request);
      const { itemId, libraryId, profile } = parse(createSchema, request.body);
      const leaves: ItemQuery = { types: ['movie', 'video', 'episode'] };
      let ids: string[];
      if (itemId) {
        const item = visibleItem(ctx, itemId, viewer);
        ids =
          item.type === 'series' || item.type === 'season'
            ? ctx.store.items
                .list(
                  {
                    types: ['episode'],
                    ...(item.type === 'series'
                      ? { seriesId: item.id }
                      : { parentId: item.id }),
                  },
                  viewer,
                )
                .map((entry) => entry.id)
            : [item.id];
      } else if (libraryId) {
        ids = ctx.store.items
          .list({ ...leaves, libraryId }, viewer)
          .map((entry) => entry.id);
      } else {
        throw new ValidationError('Es fehlt ein Titel oder eine Bibliothek.');
      }
      const files = ids.flatMap((id) =>
        ctx.store.files.ofItem(id).map((file) => file.id),
      );
      return ctx.versions.enqueue(files, profile);
    },
  );

  app.delete('/api/admin/versions/:id', async (request) => {
    ctx.auth.requireAdmin(request);
    const id = idParam(request);
    if (!ctx.store.versions.get(id)) throw new NotFoundError();
    await ctx.versions.remove(id);
    return { ok: true };
  });

  app.delete('/api/admin/versions', async (request) => {
    ctx.auth.requireAdmin(request);
    for (const row of ctx.store.versions.list()) {
      await ctx.versions.remove(row.id);
    }
    return { ok: true };
  });

  app.route({
    method: ['GET', 'HEAD'],
    url: '/api/versions/:id/stream',
    exposeHeadRoute: false,
    handler: (request, reply) => {
      const { user, viewer } = ctx.auth.requireUser(request);
      const version = ctx.versions.get(idParam(request));
      if (!version) throw new NotFoundError();
      const { file } = visibleFile(ctx, version.file_id, viewer);
      requireWithinLimit(
        user,
        { ...file, bitrate: version.info.bitrate },
        isRemote(request),
      );
      if (request.method === 'HEAD') ctx.limits.check(user);
      else ctx.limits.watch(user);
      return sendRanged(request, reply, version.path, 'video/mp4');
    },
  });

  app.post('/api/offline/progress', (request) => {
    const identity = ctx.auth.requireUser(request);
    const { entries } = parse(progressSchema, request.body);
    offlineProgress(ctx, identity, entries);
    return { ok: true };
  });
}
