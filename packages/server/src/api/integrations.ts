/**
 * Verwaltung: API-Schlüssel und Webhooks. Mit einem Schlüssel selbst ist
 * hier nichts zu erreichen (siehe `checkKey`).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  API_KEY_SCOPES,
  NotFoundError,
  ValidationError,
  WEBHOOK_EVENTS,
  type ApiKey,
  type ApiKeyCreated,
  type ApiWebhook,
} from '@sonovavi/core';
import type { ApiKeyRow, WebhookRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { idParam, parse } from './http.js';

const MAX_ENTRIES = 50;

const name = z.string().trim().min(1).max(60);

/** Ziele im Heimnetz sind gewollt; nur das Protokoll ist festgelegt. */
const target = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    const url = URL.parse(value);
    return (
      url !== null &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password
    );
  });

const webhookInput = z.object({
  name,
  url: target,
  events: z
    .array(z.enum(WEBHOOK_EVENTS))
    .min(1)
    .transform((list) => [...new Set(list)]),
  enabled: z.boolean(),
  secret: z.string().min(8).max(200).nullable().optional(),
});

const toApiWebhook = (hook: WebhookRow): ApiWebhook => ({
  id: hook.id,
  name: hook.name,
  url: hook.url,
  events: hook.events,
  enabled: hook.enabled,
  hasSecret: hook.secret !== null,
  last:
    hook.lastAt === null
      ? null
      : {
          at: hook.lastAt,
          ok: hook.lastOk === true,
          message: hook.lastMessage ?? '',
        },
});

export function integrationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { apiKeys, webhooks, users } = ctx.store;

  const toApiKey = (row: ApiKeyRow): ApiKey => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    userName: users.get(row.user_id)?.name ?? '',
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  });

  const hookOf = (id: string) => {
    const hook = webhooks.get(id);
    if (!hook) throw new NotFoundError('Diesen Webhook gibt es nicht.');
    return hook;
  };

  const room = (count: number) => {
    if (count >= MAX_ENTRIES) {
      throw new ValidationError('Mehr gehen nicht. Lösche erst alte Einträge.');
    }
  };

  app.get('/api/admin/api-keys', (request) => {
    ctx.auth.requireAdmin(request);
    return apiKeys.list().map(toApiKey);
  });

  app.post('/api/admin/api-keys', (request, reply): ApiKeyCreated => {
    const { user } = ctx.auth.requireAdmin(request);
    const input = parse(
      z.object({ name, scope: z.enum(API_KEY_SCOPES) }),
      request.body,
    );
    room(apiKeys.list().length);
    const { token, hash, prefix } = ctx.auth.newApiKey();
    const row = apiKeys.create({
      user_id: user.id,
      name: input.name,
      scope: input.scope,
      token_hash: hash,
      prefix,
    });
    void reply.header('cache-control', 'no-store');
    return { ...toApiKey(row), token };
  });

  app.delete('/api/admin/api-keys/:id', (request) => {
    ctx.auth.requireAdmin(request);
    if (!apiKeys.remove(idParam(request))) {
      throw new NotFoundError('Diesen Schlüssel gibt es nicht.');
    }
    return { ok: true };
  });

  app.get('/api/admin/webhooks', (request) => {
    ctx.auth.requireAdmin(request);
    return webhooks.list().map(toApiWebhook);
  });

  app.post('/api/admin/webhooks', (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(webhookInput, request.body);
    room(webhooks.list().length);
    return toApiWebhook(
      webhooks.create({ ...input, secret: input.secret ?? null }),
    );
  });

  app.patch('/api/admin/webhooks/:id', (request) => {
    ctx.auth.requireAdmin(request);
    const hook = hookOf(idParam(request));
    const input = parse(webhookInput.partial(), request.body);
    webhooks.save({
      ...hook,
      name: input.name ?? hook.name,
      url: input.url ?? hook.url,
      events: input.events ?? hook.events,
      enabled: input.enabled ?? hook.enabled,
      secret: input.secret === undefined ? hook.secret : input.secret,
    });
    return toApiWebhook(hookOf(hook.id));
  });

  app.delete('/api/admin/webhooks/:id', (request) => {
    ctx.auth.requireAdmin(request);
    webhooks.remove(hookOf(idParam(request)).id);
    return { ok: true };
  });

  app.post('/api/admin/webhooks/:id/test', (request) => {
    ctx.auth.requireAdmin(request);
    return ctx.webhooks.test(hookOf(idParam(request)));
  });
}
