/** Gespeicherte Filter je Konto. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  ValidationError,
  type SavedFilter,
} from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { idParam, parse } from './http.js';
import { rulesSchema } from './rules.js';

const page = z.enum(['movie', 'series', 'video']);
const LIMIT = 50;

export function filterRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { filters } = ctx.store;

  app.get('/api/filters/saved', (request): SavedFilter[] => {
    const { user } = ctx.auth.requireUser(request);
    const input = parse(z.object({ page }), request.query);
    return filters.list(user.id, input.page);
  });

  app.post('/api/filters/saved', (request): SavedFilter[] => {
    const { user } = ctx.auth.requireUser(request);
    const input = parse(
      z.object({
        page,
        name: z.string().trim().min(1).max(60),
        rules: rulesSchema,
      }),
      request.body,
    );
    const known = filters
      .list(user.id, input.page)
      .some((f) => f.name.toLowerCase() === input.name.toLowerCase());
    if (!known && filters.count(user.id) >= LIMIT) {
      throw new ValidationError(`Mehr als ${LIMIT} Filter gehen nicht.`);
    }
    filters.save(user.id, input.page, input.name, input.rules);
    return filters.list(user.id, input.page);
  });

  app.delete('/api/filters/saved/:id', (request) => {
    const { user } = ctx.auth.requireUser(request);
    if (!filters.remove(user.id, idParam(request))) {
      throw new NotFoundError('Diesen Filter gibt es nicht.');
    }
    return { ok: true };
  });
}
