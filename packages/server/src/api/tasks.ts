/** Verwaltung: wiederkehrende Aufgaben. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  TASK_IDS,
  ValidationError,
  type ApiTasks,
  type TaskId,
} from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { param, parse } from './http.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const schedule = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('off') }),
  z.strictObject({
    mode: z.literal('interval'),
    minutes: z.number().int().min(5).max(43_200),
  }),
  z.strictObject({
    mode: z.literal('daily'),
    time,
    weekday: z.number().int().min(0).max(6).nullable(),
  }),
]);

/** Jede Aufgabe nimmt nur, was zu ihr gehört. */
const INPUT = {
  scan: z.strictObject({ schedule }),
  analysis: z.strictObject({
    window: z.strictObject({ from: time, to: time }).nullable(),
  }),
  metadata: z.strictObject({ schedule }),
  cleanup: z.strictObject({
    schedule: schedule.optional(),
    trashDays: z.number().int().min(0).max(3650).optional(),
  }),
  backup: z.strictObject({
    schedule: schedule.optional(),
    keep: z.number().int().min(1).max(100).optional(),
  }),
};

export function taskRoutes(app: FastifyInstance, ctx: AppContext): void {
  const list = (): ApiTasks => ({
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tasks: ctx.tasks.list(),
  });

  const taskOf = (request: FastifyRequest): TaskId => {
    const id = TASK_IDS.find((entry) => entry === param(request, 'id'));
    if (!id) throw new NotFoundError('Diese Aufgabe gibt es nicht.');
    return id;
  };

  app.get('/api/admin/tasks', (request) => {
    ctx.auth.requireAdmin(request);
    return list();
  });

  app.patch('/api/admin/tasks/:id', (request) => {
    ctx.auth.requireAdmin(request);
    const id = taskOf(request);
    const input = parse(INPUT[id], request.body);
    if ('window' in input && input.window) {
      if (input.window.from === input.window.to) {
        throw new ValidationError('Das Zeitfenster ist leer.');
      }
    }
    ctx.tasks.configure(id, input);
    return list();
  });

  app.post('/api/admin/tasks/:id/run', (request) => {
    ctx.auth.requireAdmin(request);
    void ctx.tasks.run(taskOf(request));
    return list();
  });
}
