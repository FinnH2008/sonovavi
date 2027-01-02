/** Zwei-Faktor-Anmeldung: selbst ein- und ausschalten, Rückstellen durch die Verwaltung. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
  type ApiRecoveryCodes,
  type ApiTotpSetup,
  type ApiTotpStatus,
} from '@sonovavi/core';
import { createAttemptLimiter } from '../auth.js';
import type { AppContext } from '../context.js';
import {
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
  totpStep,
} from '../totp.js';
import { otp, password } from './account.js';
import { idParam, parse } from './http.js';

export function twoFactorRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { totp, users } = ctx.store;
  const guesses = createAttemptLimiter();

  /** Wer nur ein offen liegendes Gerät hat, soll nichts umstellen können. */
  const confirm = async (request: FastifyRequest, given: string) => {
    const identity = ctx.auth.requireUser(request);
    const { user } = identity;
    if (!user.password_hash) {
      throw new ValidationError('Lege zuerst ein Passwort fest.');
    }
    guesses.check(user.id);
    guesses.fail(user.id);
    if (!(await ctx.auth.verifySecret(given, user.password_hash))) {
      throw new AuthError('Das Passwort stimmt nicht.');
    }
    guesses.clear(user.id);
    return identity;
  };
  const withPassword = z.object({ password, code: otp.optional() });

  app.get('/api/me/totp', (request): ApiTotpStatus => {
    const { user } = ctx.auth.requireUser(request);
    const enabled = ctx.auth.hasSecondFactor(user.id);
    return {
      enabled,
      recoveryLeft: enabled ? totp.recoveryLeft(user.id) : 0,
    };
  });

  app.post('/api/me/totp/setup', async (request): Promise<ApiTotpSetup> => {
    const input = parse(withPassword, request.body);
    const { user } = await confirm(request, input.password);
    if (ctx.auth.hasSecondFactor(user.id)) {
      throw new ConflictError('Die Zwei-Faktor-Anmeldung ist schon an.');
    }
    const secret = newTotpSecret();
    totp.begin(user.id, secret);
    return {
      secret,
      uri: otpauthUri(secret, ctx.config.APP_NAME, user.name),
    };
  });

  app.post('/api/me/totp/enable', (request): ApiRecoveryCodes => {
    const { user, session } = ctx.auth.requireUser(request);
    const input = parse(z.object({ code: otp }), request.body);
    const pending = totp.get(user.id);
    if (!pending || pending.enabled_at) {
      throw new ConflictError('Beginne die Einrichtung von vorn.');
    }
    guesses.check(user.id);
    guesses.fail(user.id);
    const step = totpStep(pending.secret, input.code);
    if (step === undefined) {
      // Kein 401: Die Anmeldung selbst ist in Ordnung.
      throw new ValidationError('Der Code stimmt nicht.');
    }
    guesses.clear(user.id);
    const { codes, hashes } = newRecoveryCodes();
    totp.enable(user.id, step, hashes);
    // Was ohne zweiten Faktor angemeldet wurde, muss neu herein.
    users.deleteSessionsOf(user.id, session.token_hash);
    ctx.auth.quickConnect.forget(user.id);
    return { recoveryCodes: codes };
  });

  app.post('/api/me/totp/disable', async (request) => {
    const input = parse(withPassword, request.body);
    const { user } = await confirm(request, input.password);
    ctx.auth.secondFactor(user.id, input.code);
    totp.remove(user.id);
    return { ok: true };
  });

  app.post(
    '/api/me/totp/recovery',
    async (request): Promise<ApiRecoveryCodes> => {
      const input = parse(withPassword, request.body);
      const { user } = await confirm(request, input.password);
      if (!ctx.auth.hasSecondFactor(user.id)) {
        throw new ConflictError('Die Zwei-Faktor-Anmeldung ist aus.');
      }
      ctx.auth.secondFactor(user.id, input.code);
      const { codes, hashes } = newRecoveryCodes();
      totp.replaceRecoveryCodes(user.id, hashes);
      return { recoveryCodes: codes };
    },
  );

  app.delete('/api/admin/users/:id/totp', (request) => {
    const { user } = ctx.auth.requireAdmin(request);
    const id = idParam(request);
    if (!users.get(id)) throw new NotFoundError('Dieses Konto gibt es nicht.');
    // Sonst ginge der eigene zweite Faktor ohne Code aus.
    if (id === user.id) {
      throw new ValidationError(
        'Deinen eigenen zweiten Faktor schaltest du in den Einstellungen ab.',
      );
    }
    totp.remove(id);
    // Das Gerät ist vielleicht verloren: Auch die Anmeldungen enden.
    users.deleteSessionsOf(id);
    return { ok: true };
  });
}
