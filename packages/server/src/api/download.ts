/** Herunterladen: Auswahl je Titel und die Dateien selbst. */
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ForbiddenError,
  NotFoundError,
  type ApiDownloads,
  type ItemType,
} from '@sonovavi/core';
import { mayDownload, type ListedItem, type MediaFile } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import {
  idParam,
  idSchema,
  intSchema,
  parse,
  visibleFile,
  visibleItem,
} from './http.js';
import { videoMime } from './play.js';
import { toApiFile } from './present.js';
import { contentDisposition, sendRanged } from './stream.js';

const LOADABLE: readonly ItemType[] = ['movie', 'video', 'episode'];

const SUBTITLE_MIME: Record<string, string> = {
  '.srt': 'application/x-subrip',
  '.vtt': 'text/vtt',
  '.ass': 'text/x-ssa',
  '.ssa': 'text/x-ssa',
};

const externalSubtitles = (file: MediaFile) =>
  file.streams.filter(
    (stream) => stream.type === 'subtitle' && stream.externalPath,
  );

/** MP4 mit H.264 und AAC spielt jeder Browser ohne Hilfe. */
function playsOffline(file: MediaFile): boolean {
  const video = file.streams.find((stream) => stream.type === 'video');
  const audio = file.streams.find((stream) => stream.type === 'audio');
  return Boolean(
    file.container === 'mp4' &&
    video?.codec === 'h264' &&
    (video.bitDepth ?? 8) <= 8 &&
    (!audio || audio.codec === 'aac' || audio.codec === 'mp3'),
  );
}

/** Heißt wie das Video, damit Player den Untertitel dazu finden. */
function subtitleName(file: MediaFile, index: number, source: string) {
  const stream = file.streams.find((entry) => entry.index === index);
  return [
    path.basename(file.path, path.extname(file.path)),
    stream?.language,
    stream?.isForced ? 'forced' : undefined,
    stream?.isHearingImpaired ? 'sdh' : undefined,
  ]
    .filter(Boolean)
    .join('.')
    .concat(path.extname(source));
}

function toEntry(
  ctx: AppContext,
  item: ListedItem,
): ApiDownloads['entries'][number] {
  const files = ctx.store.files
    .ofItem(item.id)
    .filter((file) => file.missingSince === null);
  return {
    id: item.id,
    title: item.title,
    ...(item.number !== null && { number: item.number }),
    files: files.flatMap((file) => {
      const api = toApiFile(file);
      const url = `/api/download/${file.id}`;
      const part = file.part === null ? undefined : `Teil ${String(file.part)}`;
      const shared = {
        id: file.id,
        durationMs: file.durationMs,
        subtitles: externalSubtitles(file).map((stream) => ({
          label:
            api.subtitles.find((track) => track.index === stream.index)
              ?.label ?? 'Untertitel',
          url: `${url}?subtitle=${String(stream.index)}`,
        })),
        tracks: api.subtitles.flatMap((track) =>
          track.url
            ? [
                {
                  label: track.label,
                  ...(track.language && { language: track.language }),
                  url: track.url,
                },
              ]
            : [],
        ),
      };
      const original = {
        ...shared,
        label: [api.label, part, file.container.split(',')[0]?.toUpperCase()]
          .filter(Boolean)
          .join(' · '),
        size: file.size,
        url,
        playable: playsOffline(file),
      };
      const versions = ctx.versions.ready(file).map((version) => ({
        ...shared,
        label: [version.profile, part, 'vorab umgewandelt', 'MP4']
          .filter(Boolean)
          .join(' · '),
        size: version.size,
        url: `${url}?version=${version.id}`,
        playable: true,
      }));
      return [original, ...versions];
    }),
  };
}

export function downloadRoutes(app: FastifyInstance, ctx: AppContext): void {
  const allowed = (request: FastifyRequest) => {
    const { user, viewer } = ctx.auth.requireUser(request);
    if (!mayDownload(user)) {
      throw new ForbiddenError('Herunterladen ist nicht erlaubt.');
    }
    // Sonst wäre Herunterladen der Weg an der Zeitgrenze vorbei.
    ctx.limits.check(user);
    return viewer;
  };

  app.get('/api/items/:id/downloads', (request): ApiDownloads => {
    const viewer = allowed(request);
    const item = visibleItem(ctx, idParam(request), viewer);
    let items: ListedItem[] = [item];
    if (item.type === 'season') {
      items = ctx.store.items.list(
        { types: ['episode'], parentId: item.id, sort: [{ key: 'number' }] },
        viewer,
      );
    } else if (!LOADABLE.includes(item.type)) {
      throw new NotFoundError();
    }
    const { user } = ctx.auth.requireUser(request);
    return {
      offline:
        user.is_admin === 1 ||
        (user.daily_minutes === null && user.window_from === null),
      entries: items
        .map((entry) => toEntry(ctx, entry))
        .filter((entry) => entry.files.length > 0),
    };
  });

  app.route({
    method: ['GET', 'HEAD'],
    url: '/api/download/:fileId',
    exposeHeadRoute: false,
    handler: (request, reply) => {
      const viewer = allowed(request);
      const { file, item } = visibleFile(
        ctx,
        idParam(request, 'fileId'),
        viewer,
      );
      if (!LOADABLE.includes(item.type)) throw new NotFoundError();
      const { subtitle, version } = request.query as {
        subtitle?: unknown;
        version?: unknown;
      };
      if (version !== undefined) {
        const id = parse(idSchema, version);
        const found = ctx.versions.ready(file).find((entry) => entry.id === id);
        if (!found) throw new NotFoundError('Diese Fassung gibt es nicht.');
        const name = path.basename(file.path, path.extname(file.path));
        reply.header(
          'content-disposition',
          contentDisposition(`${name} [${found.profile}].mp4`),
        );
        return sendRanged(request, reply, found.path, 'video/mp4');
      }
      if (subtitle === undefined) {
        reply.header(
          'content-disposition',
          contentDisposition(path.basename(file.path)),
        );
        return sendRanged(request, reply, file.path, videoMime(file.container));
      }
      const index = parse(intSchema.min(0), subtitle);
      const source = externalSubtitles(file).find(
        (stream) => stream.index === index,
      )?.externalPath;
      if (!source) throw new NotFoundError('Diese Untertitel gibt es nicht.');
      reply.header(
        'content-disposition',
        contentDisposition(subtitleName(file, index, source)),
      );
      return sendRanged(
        request,
        reply,
        source,
        SUBTITLE_MIME[path.extname(source).toLowerCase()] ??
          'application/octet-stream',
      );
    },
  });
}
