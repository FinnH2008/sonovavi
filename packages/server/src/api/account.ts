/** Konten: Anmeldung, eigenes Profil, Geräte. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthError,
  DEFAULT_PREFERENCES,
  INTRO_MODES,
  newId,
  NotFoundError,
  PREROLL_MODES,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_COLORS,
  SUBTITLE_POSITIONS,
  SUBTITLE_SIZES,
  type ApiDevice,
  type ApiProfile,
  type ApiUser,
  type Preferences,
  type SubtitleMode,
  ValidationError,
} from '@sonovavi/core';
import {
  bitrateLimit,
  mayAccessRemotely,
  mayDownload,
  mayWatchLive,
  mayEditPlaylists,
  mayWatchTogether,
  type UserRow,
} from '@sonovavi/db';
import { createAttemptLimiter } from '../auth.js';
import type { AppContext } from '../context.js';
import { isRemote } from '../network.js';
import { idParam, idSchema, intSchema, parse } from './http.js';

const DEVICE_COOKIE = 'sonovavi_device';

const preferencesSchema = z
  .object({
    introOnStart: z.enum(INTRO_MODES),
    introBeforePlay: z.enum(PREROLL_MODES),
    introSound: z.boolean(),
    trailersBeforeMovie: intSchema.min(0).max(3),
    autoplayNext: z.boolean(),
    autoSkipIntro: z.boolean(),
    ambientLight: z.boolean(),
    reduceMotion: z.boolean(),
    dialogBoost: z.boolean(),
    normalizeVolume: z.boolean(),
    subtitleSize: z.enum(SUBTITLE_SIZES),
    subtitleColor: z.enum(SUBTITLE_COLORS),
    subtitleBackground: z.enum(SUBTITLE_BACKGROUNDS),
    subtitlePosition: z.enum(SUBTITLE_POSITIONS),
  })
  .partial();

export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const language = z
  .string()
  .regex(/^[a-zA-Z]{2,3}(-[a-zA-Z]{2})?$/)
  .nullable();
export const password = z.string().max(200);
/** Nur für neu gesetzte Passwörter; bestehende bleiben gültig. */
export const newPassword = password.refine((value) => value.length >= 8, {
  message: 'Das Passwort braucht mindestens 8 Zeichen.',
  params: { shown: true },
});
export const pin = z.string().regex(/^\d{4,8}$/);
/** Code aus der Authenticator-App oder ein Wiederherstellungscode. */
export const otp = z.string().trim().max(40);
export const subtitleMode = z.enum(['off', 'smart', 'always', 'forced']);

export function preferencesOf(user: UserRow): Preferences {
  const stored = preferencesSchema.safeParse(JSON.parse(user.preferences));
  return {
    ...DEFAULT_PREFERENCES,
    ...(stored.success ? stored.data : {}),
  } as Preferences;
}

export function toProfile(user: UserRow): ApiProfile {
  return {
    id: user.id,
    name: user.name,
    color: user.color,
    hasPassword: user.password_hash !== null,
    hasPin: user.pin_hash !== null,
  };
}

export function toApiUser(user: UserRow): ApiUser {
  return {
    ...toProfile(user),
    isAdmin: user.is_admin === 1,
    canDownload: mayDownload(user),
    maxAge: user.max_age,
    blockedTags:
      user.blocked_tags === null
        ? []
        : (JSON.parse(user.blocked_tags) as string[]),
    hideUnrated: user.hide_unrated === 1,
    dailyMinutes: user.daily_minutes,
    watchWindow:
      user.window_from === null || user.window_to === null
        ? null
        : { from: user.window_from, to: user.window_to },
    canWatchTogether: mayWatchTogether(user),
    canEditPlaylists: mayEditPlaylists(user),
    canLiveTv: mayWatchLive(user),
    maxBitrate: bitrateLimit(user) ?? null,
    remoteAllowed: mayAccessRemotely(user),
    remoteBitrate: user.is_admin === 1 ? null : user.remote_bitrate,
    libraryIds:
      user.library_ids === null
        ? null
        : (JSON.parse(user.library_ids) as string[]),
    audioLanguage: user.audio_language,
    subtitleLanguage: user.subtitle_language,
    subtitleMode: user.subtitle_mode as SubtitleMode,
    preferences: preferencesOf(user),
  };
}

/** Kurzer Gerätename aus der Kennung des Browsers. */
function deviceName(agent: string): string {
  const system =
    /(iPad|iPhone|Apple ?TV|Android|Macintosh|Windows|Linux|CrOS|Web0S|Tizen)/i.exec(
      agent,
    )?.[1];
  const browser = /(Edg|OPR|Firefox|Chrome|Safari)/.exec(agent)?.[1];
  const names: Record<string, string> = {
    Macintosh: 'Mac',
    CrOS: 'ChromeOS',
    Web0S: 'LG-Fernseher',
    Tizen: 'Samsung-Fernseher',
    Edg: 'Edge',
    OPR: 'Opera',
  };
  const parts = [browser, system].flatMap((part) =>
    part ? (names[part] ?? part) : [],
  );
  return parts.join(' auf ') || 'Browser';
}

/** Meldet im Browser an; das Gerät behält über Konten hinweg seine Kennung. */
export function startSession(
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
  user: UserRow,
): ApiUser {
  ctx.auth.admit(user, request);
  const known = request.cookies[DEVICE_COOKIE];
  const deviceId = known && /^[0-9a-f]{32}$/.test(known) ? known : newId();
  if (deviceId !== known) {
    reply.setCookie(DEVICE_COOKIE, deviceId, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      maxAge: 400 * 86_400,
    });
  }
  const { token } = ctx.auth.createSession({
    userId: user.id,
    kind: 'web',
    client: `${ctx.config.APP_NAME} Web`,
    deviceName: deviceName(request.headers['user-agent'] ?? ''),
    deviceId,
    appVersion: '',
    ip: request.ip,
  });
  ctx.auth.setCookie(reply, token, request);
  return toApiUser(user);
}

const credentials = z.object({
  name: z.string().trim().min(1).max(100),
  password: password.default(''),
  code: otp.optional(),
});

function authRoutes(app: FastifyInstance, ctx: AppContext): void {
  const pins = createAttemptLimiter();

  app.get('/api/auth/profiles', (request) =>
    ctx.store.users
      .list()
      .filter(
        (user) =>
          !user.is_hidden && (!isRemote(request) || mayAccessRemotely(user)),
      )
      .map(toProfile),
  );

  app.post('/api/auth/login', async (request, reply) => {
    const input = parse(credentials, request.body);
    const user = await ctx.auth.login(
      input.name,
      input.password,
      request.ip,
      input.code,
    );
    return startSession(ctx, request, reply, user);
  });

  app.post('/api/auth/switch', async (request, reply) => {
    const identity = ctx.auth.requireUser(request);
    const input = parse(
      z.object({
        userId: idSchema,
        pin: pin.optional(),
        password: password.optional(),
        code: otp.optional(),
      }),
      request.body,
    );
    const target = ctx.store.users.get(input.userId);
    if (!target) throw new NotFoundError('Dieses Konto gibt es nicht.');
    if (target.password_hash || target.pin_hash) {
      if (input.pin !== undefined && target.pin_hash) {
        const key = `${request.ip}|${target.id}`;
        pins.check(key);
        pins.fail(key);
        if (!(await ctx.auth.verifySecret(input.pin, target.pin_hash))) {
          throw new AuthError('Die PIN stimmt nicht.');
        }
        pins.clear(key);
        ctx.auth.secondFactor(target.id, input.code);
      } else if (input.password !== undefined && target.password_hash) {
        await ctx.auth.login(
          target.name,
          input.password,
          request.ip,
          input.code,
        );
      } else {
        throw new AuthError('Für dieses Konto braucht es PIN oder Passwort.');
      }
    } else {
      ctx.auth.secondFactor(target.id, input.code);
    }
    // Vor dem Abmelden prüfen, sonst stünde man ohne Anmeldung da.
    ctx.auth.admit(target, request);
    ctx.store.users.deleteSession(identity.session.token_hash);
    return startSession(ctx, request, reply, target);
  });

  app.post('/api/auth/logout', (request, reply) => {
    const identity = ctx.auth.requireUser(request);
    ctx.store.users.deleteSession(identity.session.token_hash);
    ctx.auth.clearCookie(reply);
    return { ok: true };
  });
}

const meSchema = z.object({
  color: color.optional(),
  audioLanguage: language.optional(),
  subtitleLanguage: language.optional(),
  subtitleMode: subtitleMode.optional(),
  currentPassword: password.optional(),
  password: newPassword.nullable().optional(),
  pin: pin.nullable().optional(),
});

function profileRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { users } = ctx.store;
  const guesses = createAttemptLimiter();
  const current = (id: string) => {
    const user = users.get(id);
    if (!user) throw new AuthError();
    return toApiUser(user);
  };

  app.get('/api/me', (request) =>
    toApiUser(ctx.auth.requireUser(request).user),
  );

  app.patch('/api/me', async (request) => {
    const { user, session } = ctx.auth.requireUser(request);
    const input = parse(meSchema, request.body);
    const patch: Parameters<typeof users.update>[1] = {
      ...(input.color && { color: input.color }),
      ...(input.audioLanguage !== undefined && {
        audio_language: input.audioLanguage,
      }),
      ...(input.subtitleLanguage !== undefined && {
        subtitle_language: input.subtitleLanguage,
      }),
      ...(input.subtitleMode && { subtitle_mode: input.subtitleMode }),
    };
    if (input.password === null && user.is_admin) {
      throw new ValidationError('Verwaltungskonten brauchen ein Passwort.');
    }
    // Wer nur ein offen liegendes Gerät hat, darf sich weder ein Passwort noch
    // eine PIN für später einrichten.
    const secret = input.password !== undefined || input.pin !== undefined;
    if (secret && user.password_hash) {
      // Auch dort soll niemand beliebig raten.
      guesses.check(user.id);
      guesses.fail(user.id);
      const given = input.currentPassword ?? '';
      if (!(await ctx.auth.verifySecret(given, user.password_hash))) {
        throw new AuthError('Das bisherige Passwort stimmt nicht.');
      }
      guesses.clear(user.id);
    }
    if (input.password !== undefined) {
      patch.password_hash = input.password
        ? await ctx.auth.hashSecret(input.password)
        : null;
    }
    if (input.pin !== undefined) {
      patch.pin_hash = input.pin ? await ctx.auth.hashSecret(input.pin) : null;
    }
    users.update(user.id, patch);
    if (input.password !== undefined) {
      users.deleteSessionsOf(user.id, session.token_hash);
    }
    return current(user.id);
  });

  app.put('/api/me/preferences', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const input = parse(preferencesSchema, request.body);
    users.update(user.id, {
      preferences: JSON.stringify({ ...preferencesOf(user), ...input }),
    });
    return current(user.id);
  });
}

function deviceRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { users } = ctx.store;

  app.get('/api/devices', (request): ApiDevice[] => {
    const { user, session } = ctx.auth.requireUser(request);
    const names = new Map(users.list().map((u) => [u.id, u.name]));
    return users
      .listSessions(user.is_admin ? undefined : user.id)
      .map((row) => ({
        id: row.id,
        client: row.client,
        deviceName: row.device_name,
        appVersion: row.app_version,
        userName: names.get(row.user_id) ?? '',
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        isCurrent: row.id === session.id,
      }));
  });

  app.delete('/api/devices/:id', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const own = user.is_admin ? undefined : user.id;
    if (!users.deleteSessionById(idParam(request), own)) {
      throw new NotFoundError('Dieses Gerät ist nicht angemeldet.');
    }
    return { ok: true };
  });

  app.post('/api/quickconnect', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const { code, totp } = parse(
      z.object({
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
        totp: otp.optional(),
      }),
      request.body,
    );
    const missing = new NotFoundError('Zu diesem Code wartet kein Gerät.');
    // Erst nachsehen, damit ein Vertipper keinen Code der App verbraucht.
    if (!ctx.auth.quickConnect.pending(code, user.id)) throw missing;
    // Ein neues Gerät ist eine neue Anmeldung und braucht den zweiten Faktor.
    ctx.auth.secondFactor(user.id, totp);
    const found = ctx.auth.quickConnect.authorize(code, user.id);
    if (!found) throw missing;
    return { client: found.client, deviceName: found.deviceName };
  });
}

export function accountRoutes(app: FastifyInstance, ctx: AppContext): void {
  authRoutes(app, ctx);
  profileRoutes(app, ctx);
  deviceRoutes(app, ctx);
}
