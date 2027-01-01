/** Zustand der App und die erste Einrichtung. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  APP_VERSION,
  ConflictError,
  ForbiddenError,
  type AppState,
} from '@sonovavi/core';
import { mayWatchLive } from '@sonovavi/db';
import type { Identity, AppContext } from '../context.js';
import { newPassword, startSession, toApiUser } from './account.js';
import { checkedPaths, libraryInput, startScan } from './admin.js';
import { listFolder } from './folders.js';
import { parse } from './http.js';
import { storeKeys } from './providers.js';
import { userName } from './users.js';

const setupSchema = z.object({
  name: userName,
  password: z.preprocess((value) => value ?? '', newPassword),
  libraries: z.array(libraryInput).max(30).default([]),
  keys: z
    .object({
      tmdb: z.string().trim().max(500),
      omdb: z.string().trim().max(500),
      mdblist: z.string().trim().max(500),
      fanart: z.string().trim().max(500),
      opensubtitles: z.string().trim().max(500),
    })
    .partial()
    .default({}),
});

export function setupRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { users, libraries } = ctx.store;
  const fresh = () => {
    if (users.count() > 0) {
      throw new ConflictError('Der Server ist schon eingerichtet.');
    }
  };

  app.get('/api/state', (request): AppState => {
    let identity: Identity | undefined;
    try {
      identity = ctx.auth.requireUser(request);
    } catch {
      // Ohne Anmeldung zeigt die App ihre Startseite.
    }
    const viewer = identity?.viewer;
    return {
      appName: ctx.config.APP_NAME,
      version: APP_VERSION,
      serverId: ctx.serverId,
      setupDone: users.count() > 0,
      user: identity ? toApiUser(identity.user) : null,
      libraries: viewer
        ? libraries
            .list()
            .filter((l) => viewer.libraryIds?.includes(l.id) ?? true)
            .map(({ id, name, kind }) => ({ id, name, kind }))
        : [],
      liveTv: Boolean(
        identity &&
        mayWatchLive(identity.user) &&
        ctx.store.liveTv.channelCount() > 0,
      ),
    };
  });

  app.get('/api/setup/folders', (request) => {
    if (users.count() > 0) {
      throw new ForbiddenError('Die Einrichtung ist abgeschlossen.');
    }
    const { path } = parse(
      z.object({ path: z.string().max(2000).optional() }),
      request.query,
    );
    return listFolder(ctx.config.mediaRoots, path);
  });

  app.post('/api/setup', async (request, reply) => {
    fresh();
    const input = parse(setupSchema, request.body);
    const checked = await Promise.all(
      input.libraries.map(async (library) => ({
        ...library,
        paths: await checkedPaths(ctx, library.paths),
      })),
    );
    const hash = await ctx.auth.hashSecret(input.password);
    const admin = ctx.store.transaction(() => {
      // Zwei gleichzeitige Einrichtungen: Nur die erste zählt.
      fresh();
      const user = users.create({
        name: input.name,
        passwordHash: hash,
        isAdmin: true,
      });
      for (const library of checked) libraries.create(library);
      storeKeys(ctx.store, input.keys);
      return user;
    });
    const user = startSession(ctx, request, reply, admin);
    if (checked.length) startScan(ctx);
    return user;
  });
}
