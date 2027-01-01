/**
 * Was der Chromecast abruft: Video, HLS, Untertitel und Plakat unter einer
 * signierten Adresse. Nur hier dürfen fremde Seiten lesen (CORS).
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ForbiddenError, NotFoundError, toVtt } from '@sonovavi/core';
import { readSubtitle } from '@sonovavi/media';
import type { CastClaims, CastSigner } from '../cast/token.js';
import type { AppContext } from '../context.js';
import { isRemote } from '../network.js';
import { param, visibleFile } from './http.js';
import { videoMime } from './play.js';
import { requireWithinLimit, SEGMENT_MIME, sendRanged } from './stream.js';

/** So lange ohne Meldung und Abruf, dann gelten die Adressen nicht mehr. */
export const CAST_IDLE_MS = 30 * 60_000;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Accept-Encoding, Range',
  'access-control-expose-headers':
    'Content-Length, Content-Range, Accept-Ranges',
};

export interface CastTicket {
  userId: string;
  itemId: string;
  fileId: string;
  hlsId?: string;
  touchedAt: number;
  stopped?: object;
}

export function castRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  signer: CastSigner,
  ticketOf: (playId: string) => CastTicket | undefined,
): void {
  /**
   * Prüft bei jedem Abruf alles neu: Seit dem Signieren können Sperren,
   * Altersgrenze oder Anmeldung sich geändert haben.
   */
  const admit = (request: FastifyRequest) => {
    const claims: CastClaims | undefined = signer.verify(
      param(request, 'token'),
    );
    const ticket = claims && ticketOf(claims.playId);
    const user = claims && ctx.store.users.get(claims.userId);
    if (
      !claims ||
      !ticket ||
      !user ||
      ticket.stopped ||
      ticket.userId !== claims.userId ||
      ticket.itemId !== claims.itemId ||
      ticket.fileId !== claims.fileId ||
      Date.now() - ticket.touchedAt > CAST_IDLE_MS ||
      !ctx.store.users
        .listSessions(user.id)
        .some((session) => session.id === claims.loginId)
    ) {
      throw new ForbiddenError('Diese Adresse gilt nicht mehr.');
    }
    ctx.auth.admit(user, request);
    const { file, item } = visibleFile(
      ctx,
      claims.fileId,
      ctx.auth.viewerOf(user),
    );
    if (item.id !== claims.itemId) throw new NotFoundError();
    ticket.touchedAt = Date.now();
    return { ticket, user, file, item };
  };

  const route = (
    url: string,
    handler: (request: FastifyRequest, reply: FastifyReply) => unknown,
  ) => {
    app.route({
      method: ['GET', 'HEAD', 'OPTIONS'],
      url: `/api/cast/:token/${url}`,
      exposeHeadRoute: false,
      handler: (request, reply) => {
        // Vor der Prüfung, damit der Empfänger auch die Absage lesen darf.
        reply.headers(CORS);
        if (request.method === 'OPTIONS') return reply.code(204).send();
        return handler(request, reply);
      },
    });
  };

  route('video', (request, reply) => {
    const { ticket, user, file } = admit(request);
    // Wird umgewandelt, gibt es die Originaldatei nicht.
    if (ticket.hlsId) throw new NotFoundError();
    requireWithinLimit(user, file, isRemote(request));
    if (request.method === 'HEAD') ctx.limits.check(user);
    else ctx.limits.watch(user);
    return sendRanged(request, reply, file.path, videoMime(file.container));
  });

  route('hls/:name', async (request, reply) => {
    const { ticket, user } = admit(request);
    const session = ticket.hlsId
      ? ctx.playback.getHls(ticket.hlsId)
      : undefined;
    if (!session) {
      throw new NotFoundError('Diese Umwandlung gibt es nicht mehr.');
    }
    ctx.limits.watch(user);
    session.touch();
    const name = param(request, 'name');
    reply.header('cache-control', 'no-store');
    if (name === 'index.m3u8') {
      return reply
        .header('content-type', 'application/vnd.apple.mpegurl')
        .send(session.playlist());
    }
    const segment = await session.segment(name);
    const stat = await fs.stat(segment);
    return reply
      .header(
        'content-type',
        SEGMENT_MIME[path.extname(segment)] ?? 'application/octet-stream',
      )
      .header('content-length', stat.size)
      .send(createReadStream(segment));
  });

  route('subtitles/:name', async (request, reply) => {
    const { user, file } = admit(request);
    const index = /^(\d{1,4})\.vtt$/.exec(param(request, 'name'))?.[1];
    const stream = file.streams.find(
      (s) => s.type === 'subtitle' && s.index === Number(index),
    );
    if (!stream || stream.isTextSubtitle === false) throw new NotFoundError();
    ctx.limits.check(user);
    const cues = await readSubtitle(ctx.tools, file.path, stream);
    return reply
      .header('content-type', 'text/vtt; charset=utf-8')
      .header('cache-control', 'private, no-cache')
      .send(toVtt(cues, 0));
  });

  route('image', async (request, reply) => {
    const { item } = admit(request);
    const row = posterOf(ctx, item);
    if (!row) throw new NotFoundError();
    const rendered = await ctx.images.render(row.path, row.tag, {
      width: 600,
    });
    return reply
      .header('content-type', rendered.mime)
      .header('cache-control', 'private, max-age=3600')
      .send(createReadStream(rendered.path));
  });
}

/** Folgen ohne eigenes Plakat zeigen das der Serie. */
export function posterOf(
  ctx: AppContext,
  item: { id: string; series_id: string | null },
) {
  return (
    ctx.store.items.image(item.id, 'poster', 0) ??
    (item.series_id
      ? ctx.store.items.image(item.series_id, 'poster', 0)
      : undefined)
  );
}
