/** Videodaten: die Datei selbst, HLS, Untertitel, Vorschaubilder, Marken. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  MediaSegmentDto,
  MediaSegmentType,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AppError,
  ForbiddenError,
  normalizeId,
  NotFoundError,
  stableId,
  type SegmentKind,
} from '@sonovavi/core';
import {
  bitrateLimit,
  mayAccessRemotely,
  mayDownload,
  type MediaFile,
  type TrickplayInfo,
  type UserRow,
  type Viewer,
} from '@sonovavi/db';
import {
  containerKey,
  jellyfinContainer,
  languageName,
  sourceFiles,
  toTicks,
} from '@sonovavi/jellyfin';
import {
  contentDisposition,
  requireWithinLimit,
  sendRanged,
} from '../api/stream.js';
import { videoMime } from '../api/play.js';
import type { AppContext, HlsSession } from '../context.js';
import { findPlayable, sourceFile, type Playable } from './data.js';
import { clientInfo, identityOf, idParam, param, queryOf } from './http.js';
import { grantAddress, type PlaySource, type PlayState } from './state.js';
import { isRemote } from '../network.js';
import { subtitleFile } from './subtitles.js';
import { sourceFileId } from './versions.js';

const M3U8 = 'application/vnd.apple.mpegurl';
const SEGMENT_TYPES: Record<string, string> = {
  '.ts': 'video/mp2t',
  '.m4s': 'video/iso.segment',
  '.mp4': 'video/mp4',
};
const SEGMENTS: Record<SegmentKind, MediaSegmentType> = {
  intro: 'Intro',
  outro: 'Outro',
  recap: 'Recap',
  preview: 'Preview',
};

export function streamRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  state: PlayState,
): void {
  const open = { config: { access: 'anonymous' as const } };

  /** Titel und Datei, sofern diese Person sie sehen darf. */
  const locate = async (
    request: FastifyRequest,
    sourceId: string | undefined,
    viewer: Viewer = identityOf(ctx, request).viewer,
  ): Promise<{ playable: Playable; file: MediaFile }> => {
    const playable = await findPlayable(ctx, idParam(request), viewer);
    const file =
      playable &&
      sourceFile(
        playable,
        sourceId
          ? sourceFileId(ctx, normalizeId(sourceId)) || undefined
          : undefined,
      );
    if (!playable || !file) throw new NotFoundError();
    return { playable, file };
  };

  /**
   * Ohne Anmeldung gilt, wer den Titel von dieser Adresse aus angefragt hat;
   * von mehreren das Konto mit Zeitgrenzen.
   */
  const streamUser = (request: FastifyRequest, itemId: string): UserRow => {
    if (clientInfo(request).token) return identityOf(ctx, request).user;
    const users = state
      .granted(grantAddress(request), itemId)
      .flatMap((id) => ctx.store.users.get(id) ?? [])
      .filter((u) => !isRemote(request) || mayAccessRemotely(u));
    const user =
      users.find((u) => u.daily_minutes !== null || u.window_from !== null) ??
      users.find((u) => bitrateLimit(u, isRemote(request)) !== undefined) ??
      users[0];
    return user ?? identityOf(ctx, request).user;
  };

  // Datei ----------------------------------------------------------------------
  const stream = async (request: FastifyRequest, reply: FastifyReply) => {
    const id = idParam(request);
    const user = streamUser(request, id);
    const query = queryOf(request);
    const { playable, file } = await locate(
      request,
      query.str('mediasourceid'),
      ctx.auth.viewerOf(user),
    );
    const asked = ctx.versions.get(
      normalizeId(query.str('mediasourceid') ?? ''),
    );
    const version = asked?.file_id === file.id ? asked : undefined;
    if (!playable.intro) {
      requireWithinLimit(
        user,
        version ? { ...file, bitrate: version.info.bitrate } : file,
        isRemote(request),
      );
    }
    if (request.method === 'HEAD') ctx.limits.check(user);
    else ctx.limits.watch(user);
    if (version) {
      return sendRanged(request, reply, version.path, 'video/mp4');
    }
    const wanted = param(request, 'container');
    if (
      query.bool('static') !== true &&
      wanted &&
      containerKey(wanted) !== containerKey(jellyfinContainer(file.container))
    ) {
      throw new AppError(
        'not_supported',
        'Umgewandelt wird nur über HLS.',
        501,
      );
    }
    return sendRanged(request, reply, file.path, videoMime(file.container));
  };
  for (const url of ['/Videos/:id/stream', '/Videos/:id/stream.:container']) {
    app.route({
      method: ['GET', 'HEAD'],
      url,
      exposeHeadRoute: false,
      ...open,
      handler: stream,
    });
  }
  for (const [url, attachment] of [
    ['/Items/:id/File', false],
    ['/Items/:id/Download', true],
  ] as const) {
    app.route({
      method: ['GET', 'HEAD'],
      url,
      exposeHeadRoute: false,
      handler: async (request, reply) => {
        const { user } = identityOf(ctx, request);
        const { playable, file } = await locate(request, undefined);
        // Der echte Jellyfin-Server sperrt nur /Download; manche Apps spielen
        // über /File ab. Ohne Recht geht /File deshalb nur nach PlaybackInfo.
        if (
          !mayDownload(user) &&
          (attachment ||
            !state.granted(grantAddress(request), playable.item.id).length)
        ) {
          throw new ForbiddenError('Herunterladen ist nicht erlaubt.');
        }
        // Wer herunterladen darf, bekommt die Datei ohnehin.
        if (!mayDownload(user) && !playable.intro) {
          requireWithinLimit(user, file, isRemote(request));
        }
        if (attachment || request.method === 'HEAD') ctx.limits.check(user);
        else ctx.limits.watch(user);
        if (attachment) {
          reply.header(
            'content-disposition',
            contentDisposition(path.basename(file.path)),
          );
        }
        return sendRanged(request, reply, file.path, videoMime(file.container));
      },
    });
  }
  // Musik führt Sonovavi nicht.
  for (const url of ['/Audio/:id/universal', '/Audio/:id/stream']) {
    app.get(url, (request) => {
      identityOf(ctx, request);
      throw new NotFoundError('Sonovavi spielt keine Musik.');
    });
  }

  // HLS ------------------------------------------------------------------------
  const playSource = async (
    request: FastifyRequest,
  ): Promise<{ source: PlaySource; session: HlsSession }> => {
    const identity = identityOf(ctx, request);
    const query = queryOf(request);
    const playSessionId = query.str('playsessionid') ?? '';
    const sourceId = normalizeId(query.str('mediasourceid') ?? '');
    const source = state.source(playSessionId, sourceId || undefined);
    if (
      !source?.plan ||
      source.userId !== identity.user.id ||
      source.itemId !== idParam(request)
    ) {
      throw new NotFoundError('Diese Wiedergabe ist nicht mehr bekannt.');
    }
    // Zu Hause ausgehandelt, unterwegs abgerufen: Dann neu aushandeln.
    const limit = bitrateLimit(identity.user, isRemote(request));
    if (limit && (source.limit ?? Infinity) > limit) {
      throw new ForbiddenError(
        'Diese Wiedergabe übersteigt die erlaubte Übertragungsrate deines Kontos.',
      );
    }
    if (!(await findPlayable(ctx, source.itemId, identity.viewer))) {
      throw new NotFoundError();
    }
    ctx.limits.watch(identity.user);
    const known = source.hlsId ? ctx.playback.getHls(source.hlsId) : undefined;
    const session =
      known ??
      (await ctx.playback.openHls(
        `jellyfin:${playSessionId}:${sourceId}`,
        source.plan,
      ));
    source.hlsId = session.id;
    session.touch();
    return { source, session };
  };

  /** Nur die eigenen Angaben weiterreichen, nicht beliebige Parameter. */
  const passOn = (request: FastifyRequest) => {
    const query = queryOf(request);
    return new URLSearchParams({
      PlaySessionId: query.str('playsessionid') ?? '',
      MediaSourceId: query.str('mediasourceid') ?? '',
      api_key: clientInfo(request).token ?? '',
    }).toString();
  };

  const playlist = (reply: FastifyReply, text: string) =>
    reply
      .header('content-type', M3U8)
      .header('cache-control', 'no-store')
      .send(text);

  app.get('/Videos/:id/master.m3u8', async (request, reply) => {
    const { source, session } = await playSource(request);
    const plan = session.plan;
    const query = passOn(request);
    const sourceId = queryOf(request).str('mediasourceid') ?? source.itemId;
    const video = plan.file.streams.find((s) => s.type === 'video');
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7'];

    for (const index of source.playlistSubtitles) {
      const track = plan.file.streams.find((s) => s.index === index);
      if (!track) continue;
      const name = (
        track.title ??
        languageName(track.language) ??
        `Untertitel ${index}`
      ).replaceAll('"', "'");
      const chosen = index === source.subtitleIndex ? 'YES' : 'NO';
      lines.push(
        `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${name}${track.isForced ? ' (erzwungen)' : ''}",` +
          `DEFAULT=${chosen},AUTOSELECT=${chosen},FORCED=${track.isForced ? 'YES' : 'NO'},` +
          `${track.language ? `LANGUAGE="${track.language}",` : ''}` +
          `URI="${sourceId}/Subtitles/${index}/subtitles.m3u8?api_key=${clientInfo(request).token ?? ''}"`,
      );
    }

    const copy = plan.video.mode === 'copy';
    const height = copy
      ? video?.height
      : Math.min(video?.height ?? 1080, plan.video.maxHeight ?? Infinity);
    const width =
      video?.width && video.height && height
        ? Math.round((video.width * height) / video.height / 2) * 2
        : undefined;
    const range = copy ? (video?.dynamicRange ?? 'SDR') : 'SDR';
    const bandwidth = Math.round(session.bandwidth());
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},AVERAGE-BANDWIDTH=${bandwidth},CODECS="${session.codecs()}"` +
        (width && height ? `,RESOLUTION=${width}x${height}` : '') +
        (video?.fps ? `,FRAME-RATE=${video.fps.toFixed(3)}` : '') +
        `,VIDEO-RANGE=${range === 'SDR' || range === 'DOVIWithSDR' ? 'SDR' : range.includes('HLG') ? 'HLG' : 'PQ'}` +
        (source.playlistSubtitles.length ? ',SUBTITLES="subs"' : ''),
      `main.m3u8?${query}`,
    );
    const info = ctx.store.files.trickplayOf(plan.file.id);
    if (info) {
      lines.push(
        `#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=${info.bandwidth},RESOLUTION=${info.width}x${info.height},CODECS="jpeg",URI="Trickplay/${info.width}/tiles.m3u8?${query}"`,
      );
    }
    return playlist(reply, `${lines.join('\n')}\n`);
  });

  app.get('/Videos/:id/main.m3u8', async (request, reply) => {
    const { session } = await playSource(request);
    return playlist(reply, session.playlist('hls1/main/', passOn(request)));
  });

  app.get('/Videos/:id/hls1/:playlistId/:segment', async (request, reply) => {
    const { session } = await playSource(request);
    const file = await session.segment(param(request, 'segment'));
    const stat = await fs.stat(file);
    return reply
      .header(
        'content-type',
        SEGMENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      )
      .header('content-length', stat.size)
      .header('cache-control', 'no-store')
      .send(createReadStream(file));
  });

  app.delete('/Videos/ActiveEncodings', async (request, reply) => {
    const identity = identityOf(ctx, request);
    const id = queryOf(request).str('playsessionid') ?? '';
    for (const source of state.sources(id)) {
      if (source.userId === identity.user.id && source.hlsId) {
        await ctx.playback.closeHls(source.hlsId);
        delete source.hlsId;
      }
    }
    return reply.code(204).send();
  });

  // Untertitel -----------------------------------------------------------------
  const subtitles = async (request: FastifyRequest, reply: FastifyReply) => {
    const { file } = await locate(request, param(request, 'sourceId'));
    const result = await subtitleFile(
      ctx,
      file,
      Number(param(request, 'index')),
      param(request, 'format').toLowerCase(),
    );
    return reply
      .header('content-type', result.mime)
      .header('cache-control', 'private, max-age=3600')
      .send(result.body);
  };
  app.get('/Videos/:id/:sourceId/Subtitles/:index/Stream.:format', subtitles);
  app.get(
    '/Videos/:id/:sourceId/Subtitles/:index/:start/Stream.:format',
    subtitles,
  );
  app.get(
    '/Videos/:id/:sourceId/Subtitles/:index/subtitles.m3u8',
    async (request, reply) => {
      const { file } = await locate(request, param(request, 'sourceId'));
      const seconds = (file.durationMs / 1000).toFixed(3);
      return playlist(
        reply,
        [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          `#EXT-X-TARGETDURATION:${Math.ceil(file.durationMs / 1000)}`,
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXT-X-PLAYLIST-TYPE:VOD',
          `#EXTINF:${seconds},`,
          `0/Stream.vtt?api_key=${clientInfo(request).token ?? ''}`,
          '#EXT-X-ENDLIST',
          '',
        ].join('\n'),
      );
    },
  );

  // Vorschaubilder -------------------------------------------------------------
  app.get('/Videos/:id/Trickplay/:width/:name', async (request, reply) => {
    const { playable, file } = await locate(
      request,
      queryOf(request).str('mediasourceid'),
    );
    const info: TrickplayInfo | undefined = ctx.store.files.trickplayOf(
      file.id,
    );
    if (!info || Number(param(request, 'width')) !== info.width) {
      throw new NotFoundError();
    }
    const perTile = info.columns * info.rows;
    const tiles = Math.ceil(info.count / perTile);
    const name = param(request, 'name').toLowerCase();
    if (name === 'tiles.m3u8') {
      const seconds = (perTile * info.intervalMs) / 1000;
      const query = new URLSearchParams({
        MediaSourceId:
          file.id === sourceFiles(playable.files)[0]?.id
            ? playable.item.id
            : file.id,
        api_key: clientInfo(request).token ?? '',
      }).toString();
      const lines = [
        '#EXTM3U',
        `#EXT-X-TARGETDURATION:${Math.ceil(seconds)}`,
        '#EXT-X-VERSION:7',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-IMAGES-ONLY',
      ];
      for (let tile = 0; tile < tiles; tile += 1) {
        lines.push(
          `#EXTINF:${seconds.toFixed(3)},`,
          `#EXT-X-TILES:RESOLUTION=${info.width}x${info.height},LAYOUT=${info.columns}x${info.rows},DURATION=${info.intervalMs / 1000}`,
          `${tile}.jpg?${query}`,
        );
      }
      lines.push('#EXT-X-ENDLIST', '');
      return playlist(reply, lines.join('\n'));
    }
    const tile = Number(/^(\d+)\.jpg$/.exec(name)?.[1]);
    if (!(tile < tiles)) throw new NotFoundError();
    const target = path.join(ctx.paths.trickplay, file.id, `${tile}.jpg`);
    const stat = await fs.stat(target).catch(() => undefined);
    if (!stat) throw new NotFoundError();
    return reply
      .header('content-type', 'image/jpeg')
      .header('content-length', stat.size)
      .header('cache-control', 'private, max-age=86400')
      .send(createReadStream(target));
  });

  // Intro und Abspann ------------------------------------------------------------
  app.get('/MediaSegments/:id', async (request) => {
    const { playable, file } = await locate(request, undefined);
    const wanted = queryOf(request)
      .list('includesegmenttypes')
      .map((type) => type.toLowerCase());
    const items: MediaSegmentDto[] = ctx.store.files
      .segments(file.id)
      .map((segment) => ({
        Id: stableId('segment', file.id, segment.kind),
        ItemId: playable.item.id,
        Type: SEGMENTS[segment.kind],
        StartTicks: toTicks(segment.start_ms),
        EndTicks: toTicks(segment.end_ms),
      }))
      .filter(
        (segment) =>
          !wanted.length || wanted.includes(segment.Type.toLowerCase()),
      );
    return { Items: items, TotalRecordCount: items.length, StartIndex: 0 };
  });
}
