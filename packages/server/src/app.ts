import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import {
  AppError,
  ForbiddenError,
  type ApiErrorBody,
  type AppConfig,
} from '@sonovavi/core';
import { createStore } from '@sonovavi/db';
import { registerApi } from './api/index.js';
import { currentMetadata, metadataSource } from './api/providers.js';
import { createAuthService } from './auth.js';
import { applyPendingRestore, createBackups } from './backup/service.js';
import type { AppContext, LiveSessions } from './context.js';
import { createEventHub } from './events.js';
import { createImages } from './images/service.js';
import { createLimits } from './limits.js';
import { createLiveTv } from './livetv/service.js';
import {
  attachSocket,
  registerJellyfin,
  startDiscovery,
} from './jellyfin/index.js';
import { createLogBuffer } from './log.js';
import { trustHomeProxy } from './network.js';
import { resolvePaths, serverIdOf } from './paths.js';
import { createPlayback } from './playback/service.js';
import { createLibrary } from './scan/scanner.js';
import { createTasks } from './tasks/scheduler.js';
import { createVersions } from './versions/service.js';
import { addedData, playbackData } from './webhooks/payloads.js';
import { createWebhooks } from './webhooks/service.js';

const SECRET_PARAMS = /([?&](?:api_?key|token|access_?token|secret)=)[^&]*/gi;
/** Die Adressen für den Chromecast tragen ihren Nachweis im Pfad. */
const CAST_TOKEN = /(\/api\/cast\/)[^/?]+/gi;
export const redactUrl = (url: string) =>
  url.replace(SECRET_PARAMS, '$1***').replace(CAST_TOKEN, '$1***');

const CSP = [
  "default-src 'self'",
  // Googles Baustein für Chromecast; er lädt nur im Player und nur über HTTPS.
  "script-src 'self' https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  // Vorschauen der Metadatendienste liegen auf deren Servern.
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const HEADERS = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'same-origin',
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const isApi = (url: string) => /^\/api(\/|\?|$)/i.test(url);

/** Fremde Seiten dürfen mit dem Cookie nichts verändern. */
function checkOrigin(request: FastifyRequest): void {
  const { origin } = request.headers;
  // Das Routenmuster, weil der Router auch „/%61pi“ als „/api“ versteht.
  const target = request.routeOptions.url ?? request.url;
  if (!origin || SAFE_METHODS.has(request.method) || !isApi(target)) return;
  let host: string | undefined;
  try {
    host = new URL(origin).host;
  } catch {
    host = undefined;
  }
  if (host !== request.host) {
    throw new ForbiddenError('Anfragen von fremden Seiten sind nicht erlaubt.');
  }
}

function errorBody(code: string, message: string): ApiErrorBody {
  return { error: { code, message } };
}

function handleError(
  error: FastifyError | AppError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    if (error.status >= 500) request.log.error({ err: error }, error.message);
    return reply.code(error.status).send(errorBody(error.code, error.message));
  }
  const status = error.statusCode ?? 500;
  if (status < 500) {
    return reply
      .code(status)
      .send(errorBody('validation', 'Die Anfrage war ungültig.'));
  }
  request.log.error({ err: error }, 'Unerwarteter Fehler');
  return reply
    .code(500)
    .send(errorBody('internal', 'Da ist etwas schiefgegangen.'));
}

/** Liefert die Web-App aus, ohne eigene Routen, die anderen im Weg stünden. */
function webApp(app: FastifyInstance, ctx: AppContext): void {
  const roots = { web: ctx.paths.web, intro: ctx.paths.intro };

  const sendFrom = async (
    reply: FastifyReply,
    root: string,
    file: string,
    cache: string,
  ): Promise<boolean> => {
    const full = path.join(root, file);
    // join räumt „..“ auf; was außerhalb landet, wird nicht ausgeliefert.
    if (!full.startsWith(path.join(root, path.sep))) return false;
    const stat = await fs.stat(full).catch(() => undefined);
    if (!stat?.isFile()) return false;
    // Nicht zurückgeben: `reply` ist thenable und käme als `undefined` an.
    void reply
      .header('cache-control', cache)
      .sendFile(path.relative(root, full), root, { cacheControl: false });
    return true;
  };

  app.setNotFoundHandler(async (request, reply) => {
    const reading = request.method === 'GET' || request.method === 'HEAD';
    let url = '/';
    try {
      url = decodeURIComponent(request.url.split('?')[0] ?? '/');
    } catch {
      // Kaputte Kodierung: wie die Startseite behandeln.
    }
    if (reading && !isApi(url)) {
      const sent = url.startsWith('/intro/')
        ? await sendFrom(
            reply,
            roots.intro,
            url.slice('/intro/'.length),
            'public, max-age=86400',
          )
        : await sendFrom(
            reply,
            roots.web,
            url,
            url.startsWith('/assets/')
              ? 'public, max-age=31536000, immutable'
              : 'no-cache',
          );
      if (sent) return reply;
      // Seitenaufrufe bekommen die App; „/“ auch ohne passenden Accept-Kopf.
      if (url === '/' || request.headers.accept?.includes('text/html')) {
        const index = await sendFrom(
          reply,
          roots.web,
          'index.html',
          'no-cache',
        );
        if (index) return reply;
      }
    }
    return reply
      .code(404)
      .send(errorBody('not_found', 'Das gibt es hier nicht.'));
  });
}

/**
 * Aufnahmen erscheinen wie alle Titel: Liegt ihr Ordner in keiner Bibliothek,
 * entsteht dafür eine.
 */
async function addRecordingLibrary(
  ctx: AppContext,
  folder: string,
): Promise<void> {
  try {
    const within = (root: string) =>
      !path.relative(root, folder).startsWith('..');
    const known = ctx.store.libraries
      .list()
      .filter((library) => library.kind !== 'photos')
      .find((library) => library.paths.some(within));
    const library =
      known ??
      ctx.store.libraries.create({
        name: 'Aufnahmen',
        kind: 'videos',
        paths: [folder],
      });
    await ctx.library.scan(library.id);
  } catch (error) {
    ctx.log.warn({ err: error }, 'Aufnahme nicht eingelesen');
  }
}

const offline: LiveSessions = {
  send: () => false,
  isConnected: () => false,
  capabilities: () => undefined,
  setCapabilities: () => undefined,
};

export async function buildApp(
  config: AppConfig,
  overrides: Partial<AppContext> = {},
) {
  const logs =
    overrides.logs ??
    createLogBuffer({
      secrets: [
        config.TMDB_API_KEY,
        config.OMDB_API_KEY,
        config.MDBLIST_API_KEY,
        config.FANART_API_KEY,
        config.OPENSUBTITLES_API_KEY,
        config.OPENSUBTITLES_PASSWORD,
      ],
      output: (line) => void process.stdout.write(line),
    });
  const app = Fastify({
    trustProxy: config.TRUST_PROXY && trustHomeProxy,
    // Sonst hält ein pausiertes Video das Beenden auf, und Stände gehen verloren.
    forceCloseConnections: true,
    routerOptions: { caseSensitive: false, maxParamLength: 500 },
    // Jellyfin-Apps setzen je nach Version einen dieser Vorsätze davor.
    rewriteUrl: (request) =>
      (request.url ?? '/').replace(
        /^\/(?:emby|mediabrowser)(?=\/|\?|$)/i,
        '',
      ) || '/',
    logger: {
      level: config.LOG_LEVEL,
      stream: logs,
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: redactUrl(request.url),
          remoteAddress: request.ip,
        }),
      },
    },
  });
  const log = app.log;

  const paths = overrides.paths ?? resolvePaths(config);
  // Nur jetzt hat niemand die Datenbank offen.
  if (!overrides.store) applyPendingRestore(paths.database, log);
  const store = overrides.store ?? createStore(paths.database);
  const events = overrides.events ?? createEventHub(log);
  const tools = overrides.tools ?? {
    ffmpeg: config.FFMPEG_PATH,
    ffprobe: config.FFPROBE_PATH,
  };
  const base = { config, store, tools, log, paths, events };

  const images = overrides.images ?? createImages(base);
  const serverId = overrides.serverId ?? serverIdOf(store);
  const webhooks =
    overrides.webhooks ??
    createWebhooks({
      store,
      log,
      server: { id: serverId, name: config.APP_NAME },
    });
  const library: AppContext['library'] =
    overrides.library ??
    createLibrary({
      ...base,
      images,
      hooks: {
        mayRun: () => ctx.tasks.analysis.mayRun(),
        before: () => ctx.tasks.analysis.before(),
        after: (ok) => ctx.tasks.analysis.after(ok),
        idle: () => ctx.tasks.analysis.idle(),
      },
      notify: {
        added(ids, known) {
          webhooks.emit('item.added', addedData(store, ids));
          for (const userId of store.notices.addEpisodes(known)) {
            events.emit({ type: 'userdata', userId, itemIds: [] });
          }
        },
        finished: (result) => webhooks.emit('scan.finished', result),
      },
      metadata: metadataSource((online) =>
        currentMetadata(config, store, library.providerKeys(), online),
      ),
    });
  const ctx: AppContext = {
    ...base,
    serverId,
    webhooks,
    images,
    library,
    auth: overrides.auth ?? createAuthService({ store, config }),
    limits: overrides.limits ?? createLimits(store),
    playback:
      overrides.playback ??
      createPlayback(base, {
        onPlayback: (event, entry) =>
          webhooks.emit(`playback.${event}`, playbackData(store, entry)),
      }),
    live: overrides.live ?? offline,
    logs,
    backups:
      overrides.backups ??
      createBackups({
        store,
        database: paths.database,
        onFailure: (kind, reason) =>
          webhooks.emit('backup.failed', {
            kind,
            ...(reason && { reason }),
          }),
      }),
    tasks: overrides.tasks ?? createTasks(() => ctx),
    versions: overrides.versions ?? createVersions(base),
    liveTv:
      overrides.liveTv ??
      createLiveTv(base, {
        recorded: (folder) => void addRecordingLibrary(ctx, folder),
      }),
  };

  await app.register(fastifyCookie);
  await app.register(fastifyStatic, {
    root: existsSync(ctx.paths.web) ? ctx.paths.web : config.dataDir,
    serve: false,
  });
  app.addHook('onRequest', (request, reply, done) => {
    reply.headers(HEADERS);
    try {
      checkOrigin(request);
      done();
    } catch (error) {
      done(error as AppError);
    }
  });
  app.setErrorHandler(handleError);
  webApp(app, ctx);

  app.get('/healthz', () => ({ status: 'ok' }));
  for (const old of ['/web', '/web/', '/web/index.html']) {
    app.get(old, (_request, reply) => reply.redirect('/', 302));
  }
  registerApi(app, ctx);
  await registerJellyfin(app, ctx);
  ctx.live = overrides.live ?? attachSocket(app.server, ctx);

  let discovery: ReturnType<typeof startDiscovery> | undefined;
  let stopping: Promise<void> | undefined;
  return {
    app,
    ctx,
    async start(): Promise<number> {
      await Promise.all(
        [ctx.paths.images, ctx.paths.imageCache, ctx.paths.trickplay].map(
          (folder) => fs.mkdir(folder, { recursive: true }),
        ),
      );
      await app.listen({ host: config.HOST, port: config.PORT });
      ctx.library.start();
      ctx.tasks.start();
      ctx.versions.start();
      ctx.liveTv.start();
      discovery = startDiscovery(ctx);
      const address = app.server.address();
      return typeof address === 'object' && address
        ? address.port
        : config.PORT;
    },
    stop(): Promise<void> {
      stopping ??= (async () => {
        ctx.tasks.stop();
        discovery?.stop();
        await app.close();
        await ctx.library.stop();
        await ctx.tasks.idle();
        await ctx.playback.stop();
        await ctx.versions.stop();
        await ctx.liveTv.stop();
        ctx.webhooks.stop();
        await ctx.webhooks.idle();
        ctx.store.close();
      })();
      return stopping;
    },
  };
}
