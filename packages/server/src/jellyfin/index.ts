/** Die Jellyfin-Schnittstelle, damit fertige Apps den Server nutzen können. */
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { AppError, ForbiddenError } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { accountRoutes } from './account.js';
import { browseRoutes } from './browse.js';
import { identityOf } from './http.js';
import { imageRoutes } from './images.js';
import { manageRoutes } from './manage.js';
import { playbackRoutes } from './playback.js';
import { playlistRoutes } from './playlists.js';
import { sessionRoutes } from './sessions.js';
import { createPlayState } from './state.js';
import { streamRoutes } from './streams.js';
import { stubRoutes } from './stubs.js';
import { systemRoutes } from './system.js';
import { userDataRoutes } from './userdata.js';

export { startDiscovery } from './discovery.js';
export { attachSocket } from './socket.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Ohne Angabe prüft die Route eine gültige Anmeldung. */
    access?: 'anonymous' | 'admin';
  }
}

function parseBody(text: string): unknown {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function registerJellyfin(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const plugin: FastifyPluginCallback = (scope, _options, done) => {
    // Manche Apps schicken leere Körper oder einen falschen Inhaltstyp mit.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      '*',
      { parseAs: 'string' },
      (_request, body, parsed) => parsed(null, parseBody(String(body))),
    );
    scope.setErrorHandler((error: Error, request, reply) => {
      const status =
        error instanceof AppError
          ? error.status
          : ((error as { statusCode?: number }).statusCode ?? 500);
      if (status >= 500 && !(error instanceof AppError)) {
        request.log.error({ err: error }, 'Unerwarteter Fehler');
      }
      return reply
        .code(status)
        .type('text/plain; charset=utf-8')
        .send(
          error instanceof AppError
            ? error.message
            : status < 500
              ? 'Die Anfrage war ungültig.'
              : 'Da ist etwas schiefgegangen.',
        );
    });
    scope.addHook('onRequest', (request, reply, next) => {
      // Web-Client und Cast-Empfänger kommen von anderen Adressen. Ohne
      // Cookie gibt es dabei nichts, was eine fremde Seite ausnutzen könnte.
      reply.header('access-control-allow-origin', '*');
      next();
    });
    scope.addHook('preHandler', (request, _reply, next) => {
      const { access } = request.routeOptions.config;
      try {
        if (access !== 'anonymous') {
          const { user } = identityOf(ctx, request);
          if (access === 'admin' && !user.is_admin) {
            throw new ForbiddenError();
          }
        }
        next();
      } catch (error) {
        next(error as Error);
      }
    });

    const urls = new Set<string>();
    scope.addHook('onRoute', (route) => {
      if (route.method !== 'OPTIONS') urls.add(route.url);
    });

    const state = createPlayState();
    systemRoutes(scope, ctx);
    accountRoutes(scope, ctx);
    sessionRoutes(scope, ctx, state);
    browseRoutes(scope, ctx);
    userDataRoutes(scope, ctx);
    playbackRoutes(scope, ctx, state);
    streamRoutes(scope, ctx, state);
    imageRoutes(scope, ctx);
    manageRoutes(scope, ctx);
    playlistRoutes(scope, ctx);
    stubRoutes(scope, ctx);

    for (const url of [...urls]) {
      scope.options(
        url,
        { config: { access: 'anonymous' as const } },
        (request, reply) =>
          reply
            .header('access-control-allow-methods', 'GET, POST, DELETE, HEAD')
            .header(
              'access-control-allow-headers',
              request.headers['access-control-request-headers'] ?? '*',
            )
            .header('access-control-max-age', '86400')
            .code(204)
            .send(),
      );
    }
    done();
  };
  await app.register(plugin);
}
