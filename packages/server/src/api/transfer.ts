/** Verwaltung: Stand aus Jellyfin oder Plex übernehmen. Nichts wird gemerkt. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ConflictError, TRANSFER_KINDS } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { jellyfinUsers } from '../transfer/jellyfin.js';
import { plexUsers } from '../transfer/plex.js';
import { runTransfer } from '../transfer/run.js';
import { LIMITS } from '../transfer/source.js';
import { idSchema, parse } from './http.js';

const source = z.object({
  kind: z.enum(TRANSFER_KINDS),
  /** Server im Heimnetz sind gewollt; nur das Protokoll ist festgelegt. */
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => {
      const url = URL.parse(value);
      return (
        url !== null &&
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    }),
  // Nur Zeichen, die in eine Kopfzeile dürfen.
  token: z
    .string()
    .trim()
    .max(500)
    .regex(/^[\w.~+/=-]+$/),
});

const request = source.extend({
  mapping: z
    .array(
      z.object({
        sourceId: z.string().regex(/^[\w-]{1,64}$/),
        userId: idSchema,
      }),
    )
    .min(1)
    .max(LIMITS.accounts),
  playlists: z.boolean(),
  watchlist: z.boolean(),
});

export function transferRoutes(app: FastifyInstance, ctx: AppContext): void {
  const base = '/api/admin/transfer';
  let running = false;

  app.post(`${base}/users`, async (incoming) => {
    ctx.auth.requireAdmin(incoming);
    const { kind, url, token } = parse(source, incoming.body);
    const load = kind === 'plex' ? plexUsers : jellyfinUsers;
    return {
      users: await load(url, token, AbortSignal.timeout(LIMITS.requestMs)),
    };
  });

  for (const [path, apply] of [
    ['preview', false],
    ['apply', true],
  ] as const) {
    app.post(`${base}/${path}`, async (incoming) => {
      ctx.auth.requireAdmin(incoming);
      const input = parse(request, incoming.body);
      // Ein Lauf hält viel im Speicher.
      if (running) throw new ConflictError('Es läuft schon eine Übernahme.');
      running = true;
      try {
        return await runTransfer(ctx, input, apply);
      } finally {
        running = false;
      }
    });
  }
}
