/** Bilder, Vorschaubögen und Untertitel. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { IMAGE_KINDS, NotFoundError, toVtt } from '@sonovavi/core';
import { readSubtitle } from '@sonovavi/media';
import type { AppContext } from '../context.js';
import {
  idParam,
  intSchema,
  param,
  parse,
  personVisible,
  visibleFile,
  visibleItem,
} from './http.js';

const IMMUTABLE = 'private, max-age=31536000, immutable';
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const imageQuery = z.object({
  w: intSchema.min(8).max(4000).optional(),
  h: intSchema.min(8).max(4000).optional(),
  fit: z.enum(['cover', 'inside']).optional(),
  v: z.string().optional(),
});

async function sendFile(
  reply: FastifyReply,
  file: string,
  mime: string,
): Promise<FastifyReply> {
  const stat = await fs.stat(file).catch(() => undefined);
  if (!stat?.isFile()) throw new NotFoundError();
  return reply
    .header('content-type', mime)
    .header('content-length', stat.size)
    .send(createReadStream(file));
}

export function assetRoutes(app: FastifyInstance, ctx: AppContext): void {
  const image = async (request: FastifyRequest, reply: FastifyReply) => {
    const { viewer } = ctx.auth.requireUser(request);
    const item = visibleItem(ctx, idParam(request, 'itemId'), viewer);
    const kind = z.enum(IMAGE_KINDS).safeParse(param(request, 'kind'));
    const position = Number(param(request, 'position') || 0);
    const row = kind.success
      ? ctx.store.items.image(item.id, kind.data, position)
      : undefined;
    if (!row) throw new NotFoundError();
    const query = parse(imageQuery, request.query);
    const rendered = await ctx.images.render(row.path, row.tag, {
      ...(query.w && { width: query.w }),
      ...(query.h && { height: query.h }),
      ...(query.fit && { fit: query.fit }),
    });
    const etag = `"${row.tag}-${query.w ?? 0}x${query.h ?? 0}${query.fit ?? ''}"`;
    reply.header(
      'cache-control',
      query.v === row.tag ? IMMUTABLE : 'private, no-cache',
    );
    reply.header('etag', etag);
    if (request.headers['if-none-match'] === etag) {
      return reply.code(304).send();
    }
    return sendFile(reply, rendered.path, rendered.mime);
  };
  app.get('/api/images/:itemId/:kind', image);
  app.get('/api/images/:itemId/:kind/:position', image);

  app.get('/api/people/:id/image', async (request, reply) => {
    const { viewer } = ctx.auth.requireUser(request);
    const id = idParam(request);
    if (!personVisible(ctx, id, viewer)) throw new NotFoundError();
    const file = await ctx.images.personImage(id);
    if (!file) throw new NotFoundError();
    reply.header('cache-control', 'private, max-age=604800');
    return sendFile(
      reply,
      file,
      MIME[path.extname(file).toLowerCase()] ?? 'image/jpeg',
    );
  });

  app.get('/api/trickplay/:fileId/:name', async (request, reply) => {
    const { viewer } = ctx.auth.requireUser(request);
    const { file } = visibleFile(ctx, idParam(request, 'fileId'), viewer);
    const sheet = /^(\d{1,4})\.jpg$/.exec(param(request, 'name'))?.[1];
    if (sheet === undefined) throw new NotFoundError();
    reply.header('cache-control', 'private, max-age=86400');
    return sendFile(
      reply,
      path.join(ctx.paths.trickplay, file.id, `${Number(sheet)}.jpg`),
      'image/jpeg',
    );
  });

  app.get('/api/subtitles/:fileId/:name', async (request, reply) => {
    const { viewer } = ctx.auth.requireUser(request);
    const { file } = visibleFile(ctx, idParam(request, 'fileId'), viewer);
    const index = /^(\d{1,4})\.vtt$/.exec(param(request, 'name'))?.[1];
    const stream = file.streams.find(
      (s) => s.type === 'subtitle' && s.index === Number(index),
    );
    if (!stream || stream.isTextSubtitle === false) throw new NotFoundError();
    const { offset } = parse(
      z.object({ offset: intSchema.default(0) }),
      request.query,
    );
    const cues = await readSubtitle(ctx.tools, file.path, stream);
    return reply
      .header('content-type', 'text/vtt; charset=utf-8')
      .header('cache-control', 'private, max-age=3600')
      .send(toVtt(cues, offset));
  });
}
