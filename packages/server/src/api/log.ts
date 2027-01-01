/** Verwaltung: das Protokoll des Servers ansehen und sichern. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { LOG_LEVELS, type LogEntry } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { redact } from '../log.js';
import { intSchema, parse } from './http.js';

const query = z.object({
  level: z.enum(LOG_LEVELS).default('info'),
  limit: intSchema.min(1).max(2000).default(300),
});

export function logRoutes(app: FastifyInstance, ctx: AppContext): void {
  const read = (request: FastifyRequest, all: boolean): LogEntry[] => {
    ctx.auth.requireAdmin(request);
    const { level, limit } = parse(query, request.query);
    // Schlüssel aus der Verwaltung kamen erst nach dem Start dazu.
    const keys = Object.values(ctx.library.providerKeys());
    return ctx.logs.entries(level, all ? undefined : limit).map((entry) => ({
      ...entry,
      message: redact(entry.message, keys),
      ...(entry.details && { details: redact(entry.details, keys) }),
    }));
  };

  app.get('/api/admin/log', (request) => read(request, false));

  app.get('/api/admin/log/download', (request, reply) => {
    const lines = read(request, true)
      .reverse()
      .map((entry) =>
        [
          new Date(entry.time).toISOString(),
          entry.level.toUpperCase(),
          entry.message,
          entry.details,
        ]
          .filter(Boolean)
          .join(' '),
      );
    return reply
      .header('content-type', 'text/plain; charset=utf-8')
      .header('content-disposition', 'attachment; filename="protokoll.txt"')
      .header('cache-control', 'no-store')
      .send(`${lines.join('\n')}\n`);
  });
}
