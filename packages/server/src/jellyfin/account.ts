/** Anmelden, Quick Connect, Konten und Anzeige-Einstellungen. */
import type {
  AuthenticationResult,
  DisplayPreferencesDto,
  QuickConnectResult,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  AuthError,
  ForbiddenError,
  normalizeLanguage,
  NotFoundError,
  TotpRequiredError,
  ValidationError,
} from '@sonovavi/core';
import { mayAccessRemotely, type UserRow } from '@sonovavi/db';
import { isoDate, subtitleModeFrom, toUser } from '@sonovavi/jellyfin';
import type { AppContext, QuickConnectRequest } from '../context.js';
import { isRemote } from '../network.js';
import {
  bodyOf,
  clientInfo,
  identityOf,
  idParam,
  param,
  queryOf,
  subjectOf,
} from './http.js';
import { toSession } from './sessions.js';

const CONFIG_KEYS = [
  'PlayDefaultAudioTrack',
  'GroupedFolders',
  'DisplayCollectionsView',
  'OrderedViews',
  'LatestItemsExcludes',
  'MyMediaExcludes',
  'HidePlayedInLatest',
  'RememberAudioSelections',
  'RememberSubtitleSelections',
  'EnableNextEpisodeAutoPlay',
  'CastReceiverId',
];

export function accountRoutes(app: FastifyInstance, ctx: AppContext): void {
  const open = { config: { access: 'anonymous' as const } };

  const signIn = (
    request: FastifyRequest,
    user: UserRow,
    device: Pick<
      QuickConnectRequest,
      'client' | 'deviceName' | 'deviceId' | 'appVersion'
    >,
  ): AuthenticationResult => {
    ctx.auth.admit(user, request);
    const { token, session } = ctx.auth.createSession({
      userId: user.id,
      kind: 'jellyfin',
      ...device,
      ip: request.ip,
    });
    const fresh = ctx.store.users.get(user.id) ?? user;
    return {
      User: toUser(fresh, ctx.serverId),
      SessionInfo: toSession(ctx, session, fresh),
      AccessToken: token,
      ServerId: ctx.serverId,
    };
  };
  const device = (request: FastifyRequest) => {
    const info = clientInfo(request);
    return {
      client: info.client,
      deviceName: info.device,
      deviceId: info.deviceId,
      appVersion: info.version,
    };
  };

  app.get('/Users/Public', open, (request) =>
    ctx.store.users
      .list()
      .filter(
        (user) =>
          !user.is_hidden && (!isRemote(request) || mayAccessRemotely(user)),
      )
      .map((user) => toUser(user, ctx.serverId)),
  );
  app.post('/Users/AuthenticateByName', open, async (request) => {
    const body = bodyOf(request);
    const name = String(body.username ?? '');
    if (!name) throw new ValidationError('Es fehlt der Name.');
    // Jellyfin-Apps haben kein Feld für einen Code. Statt ihn ans Passwort
    // anzuhängen, geht es für solche Konten nur über Quick Connect.
    let user: UserRow;
    try {
      user = await ctx.auth.login(
        name,
        String(body.pw ?? body.password ?? ''),
        request.ip,
      );
    } catch (error) {
      if (!(error instanceof TotpRequiredError)) throw error;
      throw new TotpRequiredError(
        'Dieses Konto nutzt die Zwei-Faktor-Anmeldung. Melde dich in der App mit „Quick Connect“ an und bestätige den Code in der Web-App.',
      );
    }
    return signIn(request, user, device(request));
  });
  app.post('/Users/AuthenticateWithQuickConnect', open, (request) => {
    const redeemed = ctx.auth.quickConnect.redeem(
      String(bodyOf(request).secret ?? ''),
    );
    const user = redeemed?.userId && ctx.store.users.get(redeemed.userId);
    if (!redeemed || !user) {
      throw new AuthError('Diese Anfrage wurde noch nicht bestätigt.');
    }
    return signIn(request, user, redeemed);
  });

  const quickResult = (entry: QuickConnectRequest): QuickConnectResult => ({
    Authenticated: entry.userId !== undefined,
    Secret: entry.secret,
    Code: entry.code,
    DeviceId: entry.deviceId,
    DeviceName: entry.deviceName,
    AppName: entry.client,
    AppVersion: entry.appVersion,
    DateAdded: isoDate(entry.createdAt),
  });
  app.get('/QuickConnect/Enabled', open, (_request, reply) =>
    reply.type('application/json').send('true'),
  );
  for (const method of ['GET', 'POST'] as const) {
    app.route({
      method,
      url: '/QuickConnect/Initiate',
      ...open,
      handler: (request) =>
        quickResult(ctx.auth.quickConnect.initiate(device(request))),
    });
  }
  app.get('/QuickConnect/Connect', open, (request) => {
    const entry = ctx.auth.quickConnect.bySecret(
      queryOf(request).str('secret') ?? '',
    );
    if (!entry) throw new NotFoundError('Diese Anfrage ist abgelaufen.');
    return quickResult(entry);
  });
  app.post('/QuickConnect/Authorize', (request, reply) => {
    const { user } = subjectOf(ctx, request);
    // Hier ließe sich kein Code abfragen; das gilt auch, wenn die Verwaltung
    // im Namen eines anderen Kontos bestätigen will.
    if (ctx.auth.hasSecondFactor(user.id)) {
      throw new ForbiddenError(
        'Bei Zwei-Faktor-Anmeldung bestätigst du den Code in der Web-App.',
      );
    }
    const ok = ctx.auth.quickConnect.authorize(
      queryOf(request).str('code') ?? '',
      user.id,
    );
    if (!ok) throw new NotFoundError('Dieser Code stimmt nicht.');
    return reply.type('application/json').send('true');
  });

  app.get('/Users', (request) => {
    const identity = identityOf(ctx, request);
    return ctx.store.users
      .list()
      .filter(
        (user) =>
          identity.user.is_admin ||
          user.id === identity.user.id ||
          !user.is_hidden,
      )
      .map((user) => toUser(user, ctx.serverId));
  });
  app.get('/Users/Me', (request) =>
    toUser(identityOf(ctx, request).user, ctx.serverId),
  );
  app.get('/Users/:userId', (request) => {
    idParam(request, 'userId');
    return toUser(subjectOf(ctx, request).user, ctx.serverId);
  });

  // Einstellungen der Person ---------------------------------------------------
  const saveConfiguration = (request: FastifyRequest) => {
    const { user } = subjectOf(ctx, request);
    const body = bodyOf(request);
    const stored = JSON.parse(user.jellyfin_config) as Record<string, unknown>;
    for (const key of CONFIG_KEYS) {
      const value = body[key.toLowerCase()];
      if (value !== undefined) stored[key] = value;
    }
    const language = (value: unknown, fallback: string | null) =>
      typeof value === 'string' ? (normalizeLanguage(value) ?? null) : fallback;
    ctx.store.users.update(user.id, {
      jellyfin_config: JSON.stringify(stored),
      audio_language: language(
        body.audiolanguagepreference,
        user.audio_language,
      ),
      subtitle_language: language(
        body.subtitlelanguagepreference,
        user.subtitle_language,
      ),
      ...(typeof body.subtitlemode === 'string' && {
        subtitle_mode: subtitleModeFrom(body.subtitlemode),
      }),
    });
  };
  for (const url of ['/Users/Configuration', '/Users/:userId/Configuration']) {
    app.post(url, (request, reply) => {
      saveConfiguration(request);
      return reply.code(204).send();
    });
  }

  // Anzeige-Einstellungen je Gerätefamilie -------------------------------------
  const preferencesKey = (request: FastifyRequest) => {
    const { user } = subjectOf(ctx, request);
    const client = queryOf(request).str('client') ?? 'emby';
    const id = param(request, 'id').toLowerCase();
    return { key: `displayprefs:${user.id}:${client}:${id}`, client, id };
  };
  const defaults = (client: string, id: string): DisplayPreferencesDto => ({
    Id: id,
    Client: client,
    SortBy: 'SortName',
    RememberIndexing: false,
    PrimaryImageHeight: 250,
    PrimaryImageWidth: 250,
    CustomPrefs: {},
    ScrollDirection: 'Horizontal',
    ShowBackdrop: true,
    RememberSorting: false,
    SortOrder: 'Ascending',
    ShowSidebar: false,
  });
  app.get('/DisplayPreferences/:id', (request) => {
    const { key, client, id } = preferencesKey(request);
    return ctx.store.settings.get(key, defaults(client, id));
  });
  app.post('/DisplayPreferences/:id', (request, reply) => {
    const { key, client, id } = preferencesKey(request);
    const body = bodyOf(request);
    const merged = ctx.store.settings.get(key, defaults(client, id));
    const text = (value: unknown) =>
      typeof value === 'string' ? value : undefined;
    const flag = (value: unknown, fallback: boolean | undefined) =>
      typeof value === 'boolean' ? value : (fallback ?? false);
    const custom = body.customprefs;
    ctx.store.settings.set(key, {
      ...merged,
      ...(text(body.viewtype) && { ViewType: text(body.viewtype) }),
      SortBy: text(body.sortby) ?? merged.SortBy,
      ...(text(body.indexby) && { IndexBy: text(body.indexby) }),
      CustomPrefs:
        typeof custom === 'object' && custom !== null
          ? (custom as Record<string, string | null>)
          : (merged.CustomPrefs ?? {}),
      ScrollDirection:
        text(body.scrolldirection) === 'Vertical' ? 'Vertical' : 'Horizontal',
      SortOrder:
        text(body.sortorder) === 'Descending' ? 'Descending' : 'Ascending',
      ShowBackdrop: flag(body.showbackdrop, merged.ShowBackdrop),
      ShowSidebar: flag(body.showsidebar, merged.ShowSidebar),
      RememberIndexing: flag(body.rememberindexing, merged.RememberIndexing),
      RememberSorting: flag(body.remembersorting, merged.RememberSorting),
    } satisfies DisplayPreferencesDto);
    return reply.code(204).send();
  });

  // Konten haben nur eine Farbe, kein Bild.
  for (const url of ['/UserImage', '/Users/:userId/Images/:type']) {
    app.get(url, open, (_request, reply) => reply.code(404).send());
  }
}
