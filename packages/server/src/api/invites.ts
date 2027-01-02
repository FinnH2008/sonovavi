/** Einladungen: Die Verwaltung gibt Rechte vor, die Person wählt Name und Passwort. */
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  newId,
  NotFoundError,
  type ApiInvite,
  type ApiInviteCreated,
  type InviteRights,
} from '@sonovavi/core';
import type { InviteRow } from '@sonovavi/db';
import { createAttemptLimiter } from '../auth.js';
import type { AppContext } from '../context.js';
import { isRemote } from '../network.js';
import { newPassword, startSession } from './account.js';
import { idParam, intSchema, parse } from './http.js';
import { fields, toPatch, userName, type Changes } from './users.js';

const HOUR_MS = 3_600_000;
const MAX_TRIES = 20;

/** Streng: Unbekanntes, etwa `isAdmin`, wird abgewiesen statt übergangen. */
const rightsSchema = fields
  .pick({
    canDownload: true,
    maxAge: true,
    libraryIds: true,
    blockedTags: true,
    hideUnrated: true,
    dailyMinutes: true,
    watchWindow: true,
    canWatchTogether: true,
    canEditPlaylists: true,
    canLiveTv: true,
    maxBitrate: true,
    remoteAllowed: true,
    remoteBitrate: true,
  })
  .partial()
  .strict();

const tokenSchema = z.object({ token: z.string().min(1).max(100) });
const hashOf = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const gone = () =>
  new NotFoundError('Diese Einladung ist abgelaufen oder schon benutzt.');

export function inviteRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { invites, users } = ctx.store;
  const tries = createAttemptLimiter(MAX_TRIES);

  const toApi = (row: InviteRow): ApiInvite => ({
    id: row.id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    usedBy: (row.used_by && users.get(row.used_by)?.name) || null,
    rights: JSON.parse(row.rights) as InviteRights,
  });

  /** Gültig nur, solange die einladende Person noch verwaltet. */
  const open = (token: string, ip: string) => {
    tries.check(ip);
    const invite = invites.findOpen(hashOf(token));
    if (!invite || !users.get(invite.created_by)?.is_admin) {
      tries.fail(ip);
      throw gone();
    }
    return invite;
  };

  app.get('/api/admin/invites', (request): ApiInvite[] => {
    ctx.auth.requireAdmin(request);
    return invites.list().map(toApi);
  });

  app.post('/api/admin/invites', (request): ApiInviteCreated => {
    const { user } = ctx.auth.requireAdmin(request);
    const input = parse(
      z
        .object({
          expiresInHours: intSchema
            .min(1)
            .max(30 * 24)
            .default(72),
          rights: rightsSchema.default({}),
        })
        .strict(),
      request.body,
    );
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const row = {
      id: newId(),
      token_hash: hashOf(token),
      created_by: user.id,
      rights: JSON.stringify(input.rights),
      created_at: now,
      expires_at: now + input.expiresInHours * HOUR_MS,
    };
    invites.create(row);
    return { ...toApi({ ...row, used_at: null, used_by: null }), token };
  });

  app.delete('/api/admin/invites/:id', (request) => {
    ctx.auth.requireAdmin(request);
    if (!invites.remove(idParam(request))) {
      throw new NotFoundError('Diese Einladung gibt es nicht.');
    }
    return { ok: true };
  });

  // Das Token steht im Körper, damit es in keinem Protokoll landet.
  app.post('/api/invite/check', (request) => {
    const { token } = parse(tokenSchema, request.body);
    return { expiresAt: open(token, request.ip).expires_at };
  });

  app.post('/api/invite/accept', async (request, reply) => {
    const input = parse(
      tokenSchema.extend({ name: userName, password: newPassword }),
      request.body,
    );
    const invite = open(input.token, request.ip);
    // Jeder Versuch zählt: Das Passwort zu hashen kostet Rechenzeit.
    tries.fail(request.ip);
    const rights = rightsSchema.parse(JSON.parse(invite.rights)) as Changes;
    if (rights.remoteAllowed === false && isRemote(request)) {
      throw new ForbiddenError(
        'Diese Einladung lässt sich nur im Heimnetz annehmen.',
      );
    }
    const patch = await toPatch(ctx, rights);
    const passwordHash = await ctx.auth.hashSecret(input.password);
    const created = ctx.store.transaction(() => {
      if (users.getByName(input.name)) {
        throw new ConflictError('Diesen Namen gibt es schon.');
      }
      const user = users.create({ name: input.name, passwordHash });
      users.update(user.id, { ...patch, is_admin: 0 });
      // Im Fehlerfall rollt die Transaktion auch das Konto zurück.
      if (!invites.claim(invite.id, user.id)) throw gone();
      return users.get(user.id) ?? user;
    });
    tries.clear(request.ip);
    return startSession(ctx, request, reply, created);
  });
}
