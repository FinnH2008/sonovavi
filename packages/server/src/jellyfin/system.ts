/** Serverangaben, Gestaltung, Sprachen und die Messung der Leitung. */
import { randomBytes } from 'node:crypto';
import type {
  PublicSystemInfo,
  SystemInfo,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { FSK_STEPS, JELLYFIN_API_VERSION } from '@sonovavi/core';
import { cultures } from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import { identityOf, queryOf } from './http.js';

const MAX_TEST_BYTES = 100_000_000;
const CHUNK = 64 * 1024;

export function publicInfo(
  ctx: AppContext,
  request: FastifyRequest,
): PublicSystemInfo {
  return {
    LocalAddress: `${request.protocol}://${request.headers.host ?? 'localhost'}`,
    ServerName: ctx.config.APP_NAME,
    Version: JELLYFIN_API_VERSION,
    // Daran erkennen die Apps einen Jellyfin-Server.
    ProductName: 'Jellyfin Server',
    OperatingSystem: '',
    Id: ctx.serverId,
    StartupWizardCompleted: ctx.store.users.count() > 0,
  };
}

/** Adressen aus dem eigenen Netz. */
export function isLocalAddress(ip: string): boolean {
  const address = ip.replace(/^::ffff:/, '');
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(
    address,
  );
}

const COUNTRIES = [
  ['DE', 'DEU', 'Deutschland'],
  ['AT', 'AUT', 'Österreich'],
  ['CH', 'CHE', 'Schweiz'],
  ['US', 'USA', 'Vereinigte Staaten'],
  ['GB', 'GBR', 'Vereinigtes Königreich'],
  ['FR', 'FRA', 'Frankreich'],
] as const;

export function systemRoutes(app: FastifyInstance, ctx: AppContext): void {
  const open = { config: { access: 'anonymous' as const } };

  app.get('/System/Info/Public', open, (request) => publicInfo(ctx, request));
  app.get('/System/Info', (request): SystemInfo => {
    identityOf(ctx, request);
    return {
      ...publicInfo(ctx, request),
      HasPendingRestart: false,
      IsShuttingDown: false,
      SupportsLibraryMonitor: false,
      WebSocketPortNumber: ctx.config.PORT,
      CompletedInstallations: [],
      // Die Weboberfläche läuft ohne diese Liste in den Wiedergabe-Einstellungen auf einen Fehler.
      CastReceiverApplications: [],
      CanSelfRestart: false,
      CanLaunchWebBrowser: false,
      HasUpdateAvailable: false,
    };
  });
  for (const method of ['GET', 'POST'] as const) {
    app.route({
      method,
      url: '/System/Ping',
      ...open,
      handler: (_request, reply) =>
        reply.type('application/json').send(JSON.stringify('Jellyfin Server')),
    });
  }
  app.get('/System/Endpoint', (request) => {
    const local = isLocalAddress(request.ip);
    return { IsLocal: local, IsInNetwork: local };
  });

  app.get('/Branding/Configuration', open, () => ({
    LoginDisclaimer: '',
    CustomCss: '',
    SplashscreenEnabled: false,
  }));
  for (const url of ['/Branding/Css', '/Branding/Css.css']) {
    app.get(url, open, (_request, reply) => reply.type('text/css').send(''));
  }
  app.get('/Branding/Splashscreen', open, (_request, reply) =>
    reply.code(404).send(),
  );

  app.get('/Localization/Cultures', () => cultures());
  app.get('/Localization/Countries', () =>
    COUNTRIES.map(([two, three, name]) => ({
      Name: two,
      DisplayName: name,
      TwoLetterISORegionName: two,
      ThreeLetterISORegionName: three,
    })),
  );
  app.get('/Localization/ParentalRatings', () =>
    FSK_STEPS.map((age) => ({
      Name: `FSK ${age}`,
      Value: age,
      // Diese beiden Felder schreibt Jellyfin ausnahmsweise klein.
      RatingScore: { score: age, subScore: null },
    })),
  );
  app.get('/Localization/Options', () => [{ Name: 'Deutsch', Value: 'de' }]);

  app.get('/Playback/BitrateTest', (request, reply) => {
    const size = Math.min(
      MAX_TEST_BYTES,
      Math.max(1, queryOf(request).int('size') ?? 100 * 1024),
    );
    // Zufall lässt sich unterwegs nicht zusammendrücken und verfälscht nichts.
    const block = randomBytes(Math.min(size, CHUNK));
    const chunks: Buffer[] = [];
    for (let left = size; left > 0; left -= block.length) {
      chunks.push(left >= block.length ? block : block.subarray(0, left));
    }
    return reply
      .type('application/octet-stream')
      .header('cache-control', 'no-store')
      .send(Buffer.concat(chunks, size));
  });
}
