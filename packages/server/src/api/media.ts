/** Medienverwaltung: Dateiliste, Fassungen, Umbenennen, Papierkorb, Hochladen. */
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  type FileResult,
  type MediaFileRow,
  type MediaPage,
  type TrashEntry,
} from '@sonovavi/core';
import type { MediaListRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import {
  message,
  previewRename,
  purge,
  rekey,
  rename,
  restore,
  trash,
} from '../media/files.js';
import { mediaLock } from '../media/lock.js';
import { isWritable } from '../media/paths.js';
import { upload } from '../media/upload.js';
import { merge, split } from '../media/versions.js';
import { edit, editSchema } from './actions.js';
import { startScan } from './admin.js';
import { idSchema, intSchema, parse } from './http.js';

const ids = z.array(idSchema).min(1).max(500);

const listSchema = z.object({
  view: z.enum(['all', 'duplicates', 'missing', 'unmatched']).default('all'),
  q: z.string().max(200).optional(),
  library: z.union([idSchema, z.literal('')]).optional(),
  sort: z.string().max(40).optional(),
  offset: intSchema.min(0).default(0),
  limit: intSchema.min(1).max(500).default(100),
});

const bulkSchema = z.object({
  itemIds: ids,
  patch: z.object({
    addGenres: editSchema.shape.genres,
    removeGenres: editSchema.shape.genres,
    ratingLabel: z.string().trim().max(20).optional(),
    studios: editSchema.shape.studios,
    watched: z.boolean().optional(),
  }),
});

const planSchema = z.object({
  fileId: idSchema,
  from: z.string().max(4000),
  to: z.string().max(4000),
});

function titleOf(row: MediaListRow): string {
  if (row.type !== 'episode' || !row.series_title) return row.title;
  const two = (value: number | null) => String(value ?? 0).padStart(2, '0');
  return `${row.series_title} – S${two(row.season_number)}E${two(row.number)} ${row.title}`;
}

async function page(
  ctx: AppContext,
  query: z.output<typeof listSchema>,
): Promise<MediaPage> {
  const found = ctx.store.media.list({
    view: query.view,
    offset: query.offset,
    limit: query.limit,
    ...(query.q && { search: query.q }),
    ...(query.library && { libraryId: query.library }),
    ...(query.sort && { sort: query.sort }),
  });
  const cache = new Map<string, Promise<boolean>>();
  const writable = (folder: string) => {
    let known = cache.get(folder);
    if (!known) cache.set(folder, (known = isWritable(folder)));
    return known;
  };
  const rows = await Promise.all(
    found.rows.map(async (row): Promise<MediaFileRow> => {
      const streams = JSON.parse(row.streams) as {
        type: string;
        codec?: string;
      }[];
      const codec = streams.find((s) => s.type === 'video')?.codec;
      return {
        fileId: row.file_id,
        itemId: row.item_id,
        title: titleOf(row),
        kind:
          row.type === 'movie' || row.type === 'episode' ? row.type : 'video',
        libraryId: row.library_id,
        path: row.path,
        size: row.size,
        missing: row.missing_since !== null,
        writable: await writable(path.dirname(row.path)),
        ...(row.width && { width: row.width }),
        ...(row.height && { height: row.height }),
        ...(codec && { videoCodec: codec }),
        ...(row.dynamic_range &&
          row.dynamic_range !== 'SDR' && { hdr: row.dynamic_range }),
        ...(row.duration_ms && { durationMs: row.duration_ms }),
      };
    }),
  );
  const roots = await Promise.all(
    ctx.store.libraries
      .list()
      .filter((library) => library.kind !== 'photos')
      .flatMap((library) =>
        library.paths.map(async (folder) => ({
          libraryId: library.id,
          path: folder,
          writable: await writable(folder),
        })),
      ),
  );
  return { rows, total: found.total, totalSize: found.totalSize, roots };
}

export function mediaRoutes(app: FastifyInstance, ctx: AppContext): void {
  const base = '/api/admin/media';
  const admin = (request: FastifyRequest) => ctx.auth.requireAdmin(request);
  const locked = <T>(run: () => Promise<T>) => mediaLock(ctx.store, run);
  const announce = (itemIds: string[], removedIds: string[] = []) =>
    ctx.events.emit({ type: 'library', itemIds, removedIds });
  const itemOf = (fileId: string) => ctx.store.files.get(fileId)?.itemId;

  /** Nacheinander; ein Fehlschlag hält die übrigen nicht auf. */
  async function each(
    entries: readonly { id: string; fileId: string }[],
    work: (id: string, index: number) => Promise<void>,
  ): Promise<FileResult[]> {
    const results: FileResult[] = [];
    for (const [index, { id, fileId }] of entries.entries()) {
      try {
        await work(id, index);
        results.push({ fileId, ok: true });
      } catch (error) {
        results.push({ fileId, ok: false, message: message(ctx, error) });
      }
    }
    return results;
  }

  app.get(base, (request) => {
    admin(request);
    return page(ctx, parse(listSchema, request.query));
  });

  app.post(`${base}/bulk`, (request) => {
    const { user } = admin(request);
    const { itemIds, patch } = parse(bulkSchema, request.body);
    const { items } = ctx.store;
    const found = [...new Set(itemIds)].filter((id) => items.get(id));
    const { addGenres, removeGenres, ratingLabel, studios, watched } = patch;
    ctx.store.transaction(() => {
      for (const id of found) {
        let genres: string[] | undefined;
        if (addGenres?.length || removeGenres?.length) {
          const gone = new Set(removeGenres?.map((name) => name.toLowerCase()));
          const names = [
            ...items
              .tagsOf(id)
              .filter((tag) => tag.kind === 'genre')
              .map((tag) => tag.name),
            ...(addGenres ?? []),
          ].filter((name) => !gone.has(name.toLowerCase()));
          genres = [
            ...new Map(
              names.map((name) => [name.toLowerCase(), name]),
            ).values(),
          ];
        }
        const input = {
          ...(genres && { genres }),
          ...(studios && { studios }),
          ...(ratingLabel !== undefined && {
            ratingLabel: ratingLabel || null,
          }),
        };
        // Wie beim Bearbeiten einzeln: Geändertes wird gesperrt.
        if (Object.keys(input).length) edit(ctx, id, input);
        if (watched !== undefined) {
          ctx.store.watching.setPlayed(user.id, id, watched);
        }
      }
    });
    if (watched !== undefined) {
      ctx.events.emit({ type: 'userdata', userId: user.id, itemIds: found });
    }
    announce(found);
    return { changed: found.length };
  });

  app.post(`${base}/merge`, async (request, reply) => {
    admin(request);
    const input = parse(
      z.object({ itemIds: ids, into: idSchema }),
      request.body,
    );
    const removed = await locked(async () =>
      merge(ctx, input.itemIds, input.into),
    );
    announce([input.into], removed);
    return reply.code(204).send();
  });

  app.post(`${base}/split`, async (request) => {
    admin(request);
    const { fileId } = parse(z.object({ fileId: idSchema }), request.body);
    const before = itemOf(fileId);
    const itemId = await locked(async () => split(ctx, fileId));
    announce(before ? [before, itemId] : [itemId]);
    // Der abgetrennte Titel holt sich seine Angaben beim nächsten Lauf.
    startScan(ctx, ctx.store.items.get(itemId)?.library_id ?? undefined);
    return { itemId };
  });

  app.post(`${base}/rename/preview`, async (request) => {
    admin(request);
    const { fileIds } = parse(z.object({ fileIds: ids }), request.body);
    return previewRename(ctx, fileIds);
  });

  app.post(`${base}/rename`, async (request) => {
    admin(request);
    const { plans } = parse(
      z.object({ plans: z.array(planSchema).min(1).max(500) }),
      request.body,
    );
    const results = await locked(async () => {
      const results = await each(
        plans.map((plan) => ({ id: plan.fileId, fileId: plan.fileId })),
        async (_id, index) => {
          const plan = plans[index];
          if (plan) await rename(ctx, plan);
        },
      );
      const done = results.filter((r) => r.ok).map((r) => r.fileId);
      for (const library of ctx.store.libraries.list()) {
        const own = done.filter((id) => {
          const item = ctx.store.items.get(itemOf(id) ?? '');
          return item?.library_id === library.id;
        });
        if (own.length) await rekey(ctx, library, own);
      }
      return results;
    });
    announce(results.flatMap((r) => (r.ok ? (itemOf(r.fileId) ?? []) : [])));
    return results;
  });

  app.post(`${base}/trash`, async (request) => {
    admin(request);
    const { fileIds } = parse(z.object({ fileIds: ids }), request.body);
    const affected = fileIds.flatMap((id) => itemOf(id) ?? []);
    const results = await locked(() =>
      each(
        [...new Set(fileIds)].map((id) => ({ id, fileId: id })),
        (id) => trash(ctx, id),
      ),
    );
    announce(affected);
    return results;
  });

  app.get(`${base}/trash`, (request): TrashEntry[] => {
    admin(request);
    return ctx.store.media.trashList().map((entry) => ({
      id: entry.id,
      originalPath: entry.original_path,
      size: entry.size,
      deletedAt: new Date(entry.deleted_at).toISOString(),
    }));
  });

  const entries = (wanted: readonly string[]) =>
    [...new Set(wanted)].map((id) => ({
      id,
      fileId: ctx.store.media.trashEntry(id)?.file_id ?? id,
    }));

  app.post(`${base}/trash/restore`, async (request) => {
    admin(request);
    const input = parse(z.object({ ids }), request.body);
    const wanted = entries(input.ids);
    const results = await locked(() => each(wanted, (id) => restore(ctx, id)));
    announce(results.flatMap((r) => (r.ok ? (itemOf(r.fileId) ?? []) : [])));
    return results;
  });

  app.delete(`${base}/trash`, async (request) => {
    admin(request);
    const input = parse(
      z.object({ ids: z.array(idSchema).max(5000).optional() }),
      request.body,
    );
    return locked(() =>
      each(
        entries(input.ids ?? ctx.store.media.trashList().map((e) => e.id)),
        (id) => purge(ctx, id),
      ),
    );
  });

  // Eigener Bereich: Hier kommt der Körper als Datenstrom an.
  void app.register((scope, _options, done) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, ready) => {
      ready(null, payload);
    });
    scope.put(
      `${base}/upload`,
      {
        // Erst prüfen, dann Daten annehmen.
        onRequest: (request, _reply, next) => {
          admin(request);
          next();
        },
      },
      async (request) => {
        const query = parse(
          z.object({
            library: idSchema,
            root: z.string().max(2000),
            path: z.string().min(1).max(2000),
          }),
          request.query,
        );
        const library = ctx.store.libraries.get(query.library);
        const root = library?.paths.find((folder) => folder === query.root);
        if (!library || !root || library.kind === 'photos') {
          throw new NotFoundError('Diesen Bibliotheksordner gibt es nicht.');
        }
        const length = request.headers['content-length'];
        const target = await upload(
          root,
          query.path,
          request.body as Readable,
          length === undefined ? undefined : Number(length),
        );
        startScan(ctx, library.id);
        return { path: target };
      },
    );
    done();
  });
}
