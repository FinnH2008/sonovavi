/** Verwaltung der Konten. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ApiUser,
} from '@sonovavi/core';
import type { UserRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import {
  color,
  language,
  newPassword,
  pin,
  subtitleMode,
  toApiUser,
} from './account.js';
import { idParam, idSchema, intSchema, parse } from './http.js';

export const userName = z.string().trim().min(1).max(40);

export const fields = z.object({
  name: userName,
  password: newPassword.nullable(),
  pin: pin.nullable(),
  isAdmin: z.boolean(),
  isHidden: z.boolean(),
  canDownload: z.boolean(),
  color,
  maxAge: intSchema.min(0).max(18).nullable(),
  blockedTags: z.array(z.string().trim().min(1).max(60)).max(100),
  hideUnrated: z.boolean(),
  dailyMinutes: intSchema.min(1).max(1440).nullable(),
  watchWindow: z
    .object({
      from: intSchema.min(0).max(1439),
      to: intSchema.min(0).max(1439),
    })
    .refine((window) => window.from !== window.to, {
      message: 'Anfang und Ende der Fernsehzeit dürfen nicht gleich sein.',
      params: { shown: true },
    })
    .nullable(),
  canWatchTogether: z.boolean(),
  canEditPlaylists: z.boolean(),
  canLiveTv: z.boolean(),
  // Darunter bleibt für Bild und Ton zusammen zu wenig.
  maxBitrate: intSchema.min(1_000_000).max(200_000_000).nullable(),
  remoteAllowed: z.boolean(),
  remoteBitrate: intSchema.min(1_000_000).max(200_000_000).nullable(),
  libraryIds: z.array(idSchema).max(100).nullable(),
  audioLanguage: language,
  subtitleLanguage: language,
  subtitleMode,
});

export type Changes = Partial<z.output<typeof fields>>;

export async function toPatch(
  ctx: AppContext,
  input: Changes,
): Promise<Partial<Omit<UserRow, 'id' | 'created_at'>>> {
  const hash = (secret: string | null) =>
    secret ? ctx.auth.hashSecret(secret) : null;
  return {
    ...(input.name && { name: input.name }),
    ...(input.password !== undefined && {
      password_hash: await hash(input.password),
    }),
    ...(input.pin !== undefined && { pin_hash: await hash(input.pin) }),
    ...(input.isAdmin !== undefined && { is_admin: input.isAdmin ? 1 : 0 }),
    ...(input.isHidden !== undefined && { is_hidden: input.isHidden ? 1 : 0 }),
    ...(input.canDownload !== undefined && {
      can_download: input.canDownload ? 1 : 0,
    }),
    ...(input.color && { color: input.color }),
    ...(input.maxAge !== undefined && { max_age: input.maxAge }),
    ...(input.blockedTags !== undefined && {
      blocked_tags: input.blockedTags.length
        ? JSON.stringify(input.blockedTags)
        : null,
    }),
    ...(input.hideUnrated !== undefined && {
      hide_unrated: input.hideUnrated ? 1 : 0,
    }),
    ...(input.dailyMinutes !== undefined && {
      daily_minutes: input.dailyMinutes,
    }),
    ...(input.watchWindow !== undefined && {
      window_from: input.watchWindow?.from ?? null,
      window_to: input.watchWindow?.to ?? null,
    }),
    ...(input.canWatchTogether !== undefined && {
      can_watch_together: input.canWatchTogether ? 1 : 0,
    }),
    ...(input.canEditPlaylists !== undefined && {
      can_playlists: input.canEditPlaylists ? 1 : 0,
    }),
    ...(input.canLiveTv !== undefined && {
      can_livetv: input.canLiveTv ? 1 : 0,
    }),
    ...(input.maxBitrate !== undefined && {
      max_bitrate: input.maxBitrate,
    }),
    ...(input.remoteAllowed !== undefined && {
      remote_allowed: input.remoteAllowed ? 1 : 0,
    }),
    ...(input.remoteBitrate !== undefined && {
      remote_bitrate: input.remoteBitrate,
    }),
    ...(input.libraryIds !== undefined && {
      library_ids: input.libraryIds && JSON.stringify(input.libraryIds),
    }),
    ...(input.audioLanguage !== undefined && {
      audio_language: input.audioLanguage,
    }),
    ...(input.subtitleLanguage !== undefined && {
      subtitle_language: input.subtitleLanguage,
    }),
    ...(input.subtitleMode && { subtitle_mode: input.subtitleMode }),
  };
}

const restricted = (user: UserRow) =>
  user.max_age !== null ||
  user.hide_unrated === 1 ||
  user.blocked_tags !== null;

/** Verwalter ohne Passwort stünden jedem im Netz offen. */
function requireAdminPassword(admin: boolean, hasPassword: boolean): void {
  if (admin && !hasPassword) {
    throw new ValidationError('Verwaltungskonten brauchen ein Passwort.');
  }
}

export function userRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { users } = ctx.store;
  const known = (id: string) => {
    const user = users.get(id);
    if (!user) throw new NotFoundError('Dieses Konto gibt es nicht.');
    return user;
  };
  const freeName = (name: string, ownId?: string) => {
    const other = users.getByName(name);
    if (other && other.id !== ownId) {
      throw new ConflictError('Diesen Namen gibt es schon.');
    }
  };
  const keepAdmin = (user: UserRow) => {
    if (user.is_admin && users.list().filter((u) => u.is_admin).length <= 1) {
      throw new ForbiddenError('Ein Konto muss die Verwaltung behalten.');
    }
  };

  app.get('/api/admin/users', (request): ApiUser[] => {
    ctx.auth.requireAdmin(request);
    const protectedBy = ctx.store.totp.enabledUsers();
    return users.list().map((user) => ({
      ...toApiUser(user),
      totpEnabled: protectedBy.has(user.id),
    }));
  });

  app.post('/api/admin/users', async (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(
      fields.partial().required({ name: true }),
      request.body,
    );
    const patch = await toPatch(ctx, input);
    // Nach dem Rechnen prüfen, sonst entstehen bei Doppelklick zwei.
    freeName(input.name);
    requireAdminPassword(input.isAdmin === true, Boolean(input.password));
    const created = ctx.store.transaction(() => {
      const user = users.create({ name: input.name, passwordHash: null });
      users.update(user.id, patch);
      return known(user.id);
    });
    return toApiUser(created);
  });

  app.patch('/api/admin/users/:id', async (request) => {
    const { session } = ctx.auth.requireAdmin(request);
    const id = known(idParam(request)).id;
    const input = parse(fields.partial(), request.body);
    const patch = await toPatch(ctx, input);
    const user = known(id);
    if (input.name) freeName(input.name, id);
    if (input.isAdmin === false) keepAdmin(user);
    if (input.isAdmin && input.maxAge) {
      throw new ValidationError('Verwaltungskonten haben keine Altersgrenze.');
    }
    // Alte Verwalterkonten ohne Passwort bleiben sonst bearbeitbar.
    const promoted = input.isAdmin === true && !user.is_admin;
    if (input.password === null || promoted) {
      requireAdminPassword(
        input.isAdmin ?? user.is_admin === 1,
        Boolean(
          patch.password_hash === undefined
            ? user.password_hash
            : patch.password_hash,
        ),
      );
    }
    // Neuer oder aufgehobener Kinderschutz: Live-TV folgt wieder der Vorgabe.
    if (
      input.canLiveTv === undefined &&
      restricted({ ...user, ...patch }) !== restricted(user)
    ) {
      patch.can_livetv = null;
    }
    users.update(id, patch);
    if (input.password !== undefined) {
      users.deleteSessionsOf(id, session.token_hash);
    }
    return toApiUser(known(id));
  });

  app.delete('/api/admin/users/:id', (request) => {
    ctx.auth.requireAdmin(request);
    const user = known(idParam(request));
    keepAdmin(user);
    users.remove(user.id);
    return { ok: true };
  });
}
