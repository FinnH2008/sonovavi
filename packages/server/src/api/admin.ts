/** Verwaltung: Bibliotheken, Einlesen und Zustand des Servers. */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  LIBRARY_KINDS,
  NotFoundError,
  type AdminStatus,
  type ApiLibrary,
  type NowPlaying,
} from '@sonovavi/core';
import type { Library, Viewer } from '@sonovavi/db';
import { run } from '@sonovavi/media';
import type { AppContext } from '../context.js';
import { dropPreviews } from '../photos/scan.js';
import { toCards } from './cards.js';
import { allowedFolder, listFolder } from './folders.js';
import { idParam, idSchema, parse } from './http.js';

const EVERYTHING: Viewer = { userId: '', maxAge: null, libraryIds: null };

export const libraryName = z.string().trim().min(1).max(80);
export const libraryPaths = z.array(z.string().min(1).max(1000)).min(1).max(20);
export const libraryInput = z.object({
  name: libraryName,
  kind: z.enum(LIBRARY_KINDS),
  paths: libraryPaths,
  metadataLanguage: z
    .string()
    .regex(/^[a-z]{2}$/)
    .nullable()
    .optional(),
});

/** Nur freigegebene Ordner; gespeichert wird der echte Pfad. */
export function checkedPaths(
  ctx: AppContext,
  paths: readonly string[],
): Promise<string[]> {
  return Promise.all(
    paths.map((folder) => allowedFolder(ctx.config.mediaRoots, folder)),
  );
}

export function startScan(ctx: AppContext, libraryId?: string): void {
  ctx.library.scan(libraryId).catch((error: unknown) => {
    ctx.log.error({ err: error }, 'Einlesen fehlgeschlagen');
  });
}

async function toApiLibrary(
  ctx: AppContext,
  library: Library,
): Promise<ApiLibrary> {
  const reachable = await Promise.all(
    library.paths.map((folder) =>
      fs.readdir(folder).then(
        () => true,
        () => false,
      ),
    ),
  );
  return {
    id: library.id,
    name: library.name,
    kind: library.kind,
    paths: library.paths,
    metadataLanguage: library.metadataLanguage,
    itemCount:
      library.kind === 'photos'
        ? ctx.store.photos.count(library.id)
        : ctx.store.items.count(
            { libraryId: library.id, types: ['movie', 'series', 'video'] },
            EVERYTHING,
          ),
    scannedAt: library.scannedAt,
    unreachable: library.paths.filter((_, index) => !reachable[index]),
  };
}

async function sizeOf(target: string): Promise<number> {
  const entries = await fs
    .readdir(target, { recursive: true, withFileTypes: true })
    .catch(() => []);
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const stat = await fs
      .stat(path.join(entry.parentPath, entry.name))
      .catch(() => undefined);
    total += stat?.size ?? 0;
  }
  return total;
}

function playing(ctx: AppContext): NowPlaying[] {
  return ctx.playback.nowPlaying().flatMap((entry) => {
    const item = ctx.store.items.getListed(entry.item.id, EVERYTHING);
    const [card] = item ? toCards(ctx, [item]) : [];
    if (!card) return [];
    const { user, session } = entry.identity;
    return {
      sessionId: entry.playSessionId,
      userId: user.id,
      userName: user.name,
      userColor: user.color,
      client: session.client,
      device: session.device_name,
      item: card,
      positionMs: entry.positionMs,
      durationMs: entry.durationMs,
      paused: entry.paused,
      method: entry.method,
      reasons: entry.reasons,
      remote: entry.remote,
    };
  });
}

/** Sagt Jellyfin-Apps Bescheid; die Web-App erfährt es über die Ereignisse. */
function tellApp(
  ctx: AppContext,
  sessionId: string,
  message?: string,
): boolean {
  const send = (MessageType: string, Data: Record<string, unknown>) =>
    ctx.live.send(sessionId, { MessageType, Data });
  if (message) {
    send('GeneralCommand', {
      Name: 'DisplayMessage',
      Arguments: {
        Header: ctx.config.APP_NAME,
        Text: message,
        TimeoutMs: '10000',
      },
    });
  }
  return send('Playstate', { Command: 'Stop' });
}

function createStatus(ctx: AppContext): () => Promise<AdminStatus> {
  let ffmpeg: string | undefined;
  return async () => {
    ffmpeg ??= await run(ctx.tools.ffmpeg, ['-version'], {
      timeoutMs: 5000,
    }).then(
      ({ stdout }) => /version (\S+)/.exec(stdout.toString())?.[1] ?? '',
      () => '',
    );
    const count = (type: 'movie' | 'series' | 'episode' | 'video') =>
      ctx.store.items.count({ types: [type] }, EVERYTHING);
    const [database, images, cache, photos, trickplay, transcodes] =
      await Promise.all([
        databaseSize(ctx.paths.database),
        sizeOf(ctx.paths.images),
        sizeOf(ctx.paths.imageCache),
        sizeOf(ctx.paths.photos),
        sizeOf(ctx.paths.trickplay),
        sizeOf(ctx.paths.transcodes),
      ]);
    return {
      ...ctx.library.status(),
      quotes: ctx.store.files.quoteCount(),
      counts: {
        movies: count('movie'),
        series: count('series'),
        episodes: count('episode'),
        videos: count('video'),
      },
      storage: {
        database,
        images: images + cache + photos,
        trickplay,
        transcodes,
      },
      hwaccel: ctx.playback.encoderName(),
      ffmpeg,
      playing: playing(ctx),
    };
  };
}

/** Im WAL-Betrieb steht frisch Geschriebenes zuerst in der Nebendatei. */
async function databaseSize(file: string): Promise<number> {
  const sizes = await Promise.all(
    [file, `${file}-wal`].map((part) =>
      fs.stat(part).then(
        (stat) => stat.size,
        () => 0,
      ),
    ),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

export function adminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { libraries } = ctx.store;
  const status = createStatus(ctx);
  const known = (id: string) => {
    const library = libraries.get(id);
    if (!library) throw new NotFoundError('Diese Bibliothek gibt es nicht.');
    return library;
  };

  app.get('/api/admin/libraries', (request) => {
    ctx.auth.requireAdmin(request);
    return Promise.all(
      libraries.list().map((library) => toApiLibrary(ctx, library)),
    );
  });

  app.post('/api/admin/libraries', async (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(libraryInput, request.body);
    const library = libraries.create({
      name: input.name,
      kind: input.kind,
      metadataLanguage: input.metadataLanguage ?? null,
      paths: await checkedPaths(ctx, input.paths),
    });
    startScan(ctx, library.id);
    return toApiLibrary(ctx, library);
  });

  app.patch('/api/admin/libraries/:id', async (request) => {
    ctx.auth.requireAdmin(request);
    const { id, metadataLanguage } = known(idParam(request));
    const input = parse(
      z.object({
        name: libraryName.optional(),
        paths: libraryPaths.optional(),
        metadataLanguage: libraryInput.shape.metadataLanguage,
      }),
      request.body,
    );
    libraries.update(id, {
      ...(input.name && { name: input.name }),
      ...(input.paths && { paths: await checkedPaths(ctx, input.paths) }),
      ...(input.metadataLanguage !== undefined && {
        metadataLanguage: input.metadataLanguage,
      }),
    });
    const relabel =
      input.metadataLanguage !== undefined &&
      input.metadataLanguage !== metadataLanguage &&
      ctx.config.METADATA_ONLINE;
    // Die Angaben in der neuen Sprache holen; das liest auch gleich ein.
    if (relabel) ctx.library.refreshAll(id);
    else if (input.paths) startScan(ctx, id);
    return toApiLibrary(ctx, known(id));
  });

  app.delete('/api/admin/libraries/:id', async (request) => {
    ctx.auth.requireAdmin(request);
    const { id } = known(idParam(request));
    const removedIds = ctx.store.items
      .list({ libraryId: id, includeEmpty: true }, EVERYTHING)
      .map((item) => item.id);
    const photoIds = ctx.store.photos.ofLibrary(id).map((photo) => photo.id);
    ctx.store.transaction(() => {
      libraries.remove(id);
      ctx.store.items.pruneEmpty();
    });
    await dropPreviews(ctx.paths, photoIds);
    ctx.events.emit({ type: 'library', itemIds: [], removedIds });
    return { ok: true };
  });

  app.post('/api/admin/scan', (request) => {
    ctx.auth.requireAdmin(request);
    const { libraryId } = parse(
      z.object({ libraryId: idSchema.optional() }),
      request.body,
    );
    if (libraryId) {
      known(libraryId);
      startScan(ctx, libraryId);
    } else void ctx.tasks.run('scan');
    return { ok: true };
  });

  app.post('/api/admin/metadata/refresh', (request) => {
    ctx.auth.requireAdmin(request);
    ctx.library.refreshAll();
    return { ok: true };
  });

  app.post('/api/admin/playing/stop', (request) => {
    ctx.auth.requireAdmin(request);
    const { userId, sessionId, message } = parse(
      z.object({
        userId: idSchema,
        sessionId: z.string().min(1).max(500),
        message: z.string().trim().max(200).optional(),
      }),
      request.body,
    );
    const entry = ctx.playback.terminate(userId, sessionId, message);
    if (!entry) throw new NotFoundError('Diese Wiedergabe läuft nicht mehr.');
    const { session } = entry.identity;
    return {
      ok: true,
      notified:
        session.kind !== 'jellyfin' || tellApp(ctx, session.id, message),
    };
  });

  app.get('/api/admin/status', (request) => {
    ctx.auth.requireAdmin(request);
    return status();
  });

  app.get('/api/admin/folders', (request) => {
    ctx.auth.requireAdmin(request);
    const { path: folder } = parse(
      z.object({ path: z.string().max(2000).optional() }),
      request.query,
    );
    return listFolder(ctx.config.mediaRoots, folder);
  });

  app.get('/api/admin/unmatched', (request) => {
    const { viewer } = ctx.auth.requireAdmin(request);
    const found = ctx.store.items.list(
      {
        types: ['movie', 'series', 'video'],
        matchState: 'unmatched',
        includeEmpty: true,
      },
      viewer,
    );
    return { items: toCards(ctx, found), total: found.length };
  });
}
