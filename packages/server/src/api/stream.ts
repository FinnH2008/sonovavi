/** Auslieferung der Videodaten: Dateien mit Range und HLS. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ForbiddenError, NotFoundError } from '@sonovavi/core';
import { bitrateLimit, type MediaFile, type UserRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { isRemote } from '../network.js';
import { idParam, param, visibleFile } from './http.js';
import { videoMime } from './play.js';

type Range = { start: number; end: number } | 'unsatisfiable' | undefined;

/** Nur ein Bereich; mehrere werden wie keiner behandelt (RFC 9110 erlaubt das). */
export function parseRange(header: string | undefined, size: number): Range {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match) return undefined;
  const [, from = '', to = ''] = match;
  if (!from && !to) return undefined;
  if (!from) {
    const length = Math.min(Number(to), size);
    return length > 0
      ? { start: size - length, end: size - 1 }
      : 'unsatisfiable';
  }
  const start = Number(from);
  if (to && Number(to) < start) return undefined;
  if (start >= size) return 'unsatisfiable';
  return { start, end: to ? Math.min(Number(to), size - 1) : size - 1 };
}

export async function sendRanged(
  request: FastifyRequest,
  reply: FastifyReply,
  file: string,
  mime: string,
): Promise<FastifyReply> {
  const stat = await fs.stat(file).catch(() => undefined);
  if (!stat?.isFile()) throw new NotFoundError('Die Datei ist nicht da.');
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const modified = stat.mtime.toUTCString();
  const condition = request.headers['if-range'];
  // Hat sich die Datei geändert, passt der alte Ausschnitt nicht mehr.
  const range =
    condition === undefined || condition === etag || condition === modified
      ? parseRange(request.headers.range, stat.size)
      : undefined;

  reply
    .header('accept-ranges', 'bytes')
    .header('etag', etag)
    .header('last-modified', modified)
    .header('cache-control', 'private, no-cache');
  if (range === 'unsatisfiable') {
    return reply
      .code(416)
      .header('content-range', `bytes */${stat.size}`)
      .send();
  }
  if (range) {
    reply
      .code(206)
      .header(
        'content-range',
        `bytes ${range.start}-${range.end}/${stat.size}`,
      );
  }
  reply
    .header('content-type', mime)
    .header('content-length', range ? range.end - range.start + 1 : stat.size);
  if (request.method === 'HEAD') return reply.send();
  return reply.send(createReadStream(file, range));
}

/** Dateiname für alle Browser: schlichter Ersatz und die genaue Fassung. */
export function contentDisposition(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
  const exact = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${exact}`;
}

export const SEGMENT_MIME: Record<string, string> = {
  '.ts': 'video/mp2t',
  '.m4s': 'video/iso.segment',
  '.mp4': 'video/mp4',
};

/** Die Originaldatei gibt es nur innerhalb der Grenze des Kontos. */
export function requireWithinLimit(
  user: UserRow,
  file: MediaFile,
  remote: boolean,
): void {
  const limit = bitrateLimit(user, remote);
  if (limit && (!file.bitrate || file.bitrate > limit)) {
    throw new ForbiddenError(
      'Diese Datei übersteigt die erlaubte Übertragungsrate deines Kontos.',
    );
  }
}

export function streamRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.route({
    method: ['GET', 'HEAD'],
    url: '/api/stream/:fileId',
    exposeHeadRoute: false,
    handler: (request, reply) => {
      const { user, viewer } = ctx.auth.requireUser(request);
      const { file } = visibleFile(ctx, idParam(request, 'fileId'), viewer);
      requireWithinLimit(user, file, isRemote(request));
      if (request.method === 'HEAD') ctx.limits.check(user);
      else ctx.limits.watch(user);
      return sendRanged(request, reply, file.path, videoMime(file.container));
    },
  });

  const hls = (request: FastifyRequest) => {
    const { user, viewer } = ctx.auth.requireUser(request);
    const session = ctx.playback.getHls(param(request, 'sid'));
    if (!session)
      throw new NotFoundError('Diese Umwandlung gibt es nicht mehr.');
    visibleFile(ctx, session.plan.file.id, viewer);
    ctx.limits.watch(user);
    session.touch();
    return session;
  };

  app.get('/api/hls/:sid/index.m3u8', (request, reply) =>
    reply
      .header('content-type', 'application/vnd.apple.mpegurl')
      .header('cache-control', 'no-store')
      .send(hls(request).playlist()),
  );

  app.get('/api/hls/:sid/:segment', async (request, reply) => {
    const file = await hls(request).segment(param(request, 'segment'));
    const stat = await fs.stat(file);
    return reply
      .header(
        'content-type',
        SEGMENT_MIME[path.extname(file)] ?? 'application/octet-stream',
      )
      .header('content-length', stat.size)
      .header('cache-control', 'no-store')
      .send(createReadStream(file));
  });
}
