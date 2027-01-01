/** Abspielen: Ticket, Fortschritt und Vorprogramm. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  newId,
  NotFoundError,
  ValidationError,
  type CardItem,
  type PlayCapabilities,
  type PlayRequest,
  type PlayTicket,
} from '@sonovavi/core';
import { bitrateLimit, type ListedItem, type MediaFile } from '@sonovavi/db';
import { createCastSigner } from '../cast/token.js';
import { partAt, timelineOf, type Timeline } from '../playback/parts.js';
import { decidePlayback } from '../playback/decision.js';
import type { AppContext, Identity } from '../context.js';
import { pickForWeb } from '../versions/select.js';
import { isRemote } from '../network.js';
import { preferencesOf } from './account.js';
import { cardsById, toCards } from './cards.js';
import { castRoutes, posterOf } from './cast.js';
import { dailyShuffle } from './home.js';
import { playTarget } from './detail.js';
import { chooseTracks, matchTrack } from './tracks.js';
import { idParam, idSchema, intSchema, parse, visibleItem } from './http.js';
import {
  toApiFile,
  toApiLight,
  toApiSegment,
  toApiTimeline,
  toApiTrickplay,
} from './present.js';

const FORGET_MS = 24 * 3_600_000;

/** Was der Standard-Empfänger auf jedem Chromecast abspielt. */
const CAST_CAPABILITIES: PlayCapabilities = {
  h264: true,
  hevc: false,
  av1: false,
  vp9: false,
  hdr: false,
  aac: true,
  opus: false,
  ac3: false,
  eac3: false,
  flac: false,
  mkv: false,
  maxHeight: 1080,
};
const HOUR_MS = 3_600_000;

const capability = z.boolean().default(false);
const playSchema = z.object({
  capabilities: z.object({
    h264: capability,
    hevc: capability,
    av1: capability,
    vp9: capability,
    hdr: capability,
    aac: capability,
    opus: capability,
    ac3: capability,
    eac3: capability,
    flac: capability,
    mkv: capability,
    maxHeight: intSchema.positive().optional(),
  }),
  fileId: idSchema.optional(),
  audioIndex: intSchema.min(0).optional(),
  subtitleIndex: intSchema.min(-1).optional(),
  startMs: intSchema.min(0).optional(),
  maxBitrate: intSchema.min(100_000).optional(),
  maxHeight: intSchema.min(144).optional(),
  /** Für den Chromecast: signierte Adressen statt Anmeldung. */
  cast: z.boolean().default(false),
});

const progressSchema = z.object({
  positionMs: z.number().min(0),
  paused: z.boolean().default(false),
  audioIndex: intSchema.optional(),
  subtitleIndex: intSchema.optional(),
});

interface Ticket {
  userId: string;
  itemId: string;
  fileId: string;
  method: PlayTicket['method'];
  reasons: string[];
  hlsId?: string;
  started: boolean;
  touchedAt: number;
  /** Von der Verwaltung beendet, mit ihrer Nachricht. */
  stopped?: { message?: string };
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ts: 'video/mp2t',
  avi: 'video/x-msvideo',
};
export const videoMime = (container: string) =>
  MIME[container] ?? 'application/octet-stream';

/** Zu Serien, Staffeln und Sammlungen gehört der Titel, der als Nächstes kommt. */
function playable(ctx: AppContext, id: string, identity: Identity): ListedItem {
  const item = visibleItem(ctx, id, identity.viewer);
  if (!['series', 'season', 'collection'].includes(item.type)) return item;
  const target = playTarget(ctx, item, identity.viewer);
  if (!target) throw new NotFoundError('Hier gibt es nichts abzuspielen.');
  return visibleItem(ctx, target.id, identity.viewer);
}

async function prepare(
  ctx: AppContext,
  identity: Identity,
  item: ListedItem,
  request: PlayRequest,
  sessionKey: string,
  limit: number | undefined,
  useVersions: boolean,
) {
  const found = ctx.playback.resolve(item.id, request.fileId);
  if (!found) throw new NotFoundError('Zu diesem Titel gibt es keine Datei.');
  const { file, timeline, startMs, offsetMs, wish } = choosePart(
    ctx,
    item,
    found.file,
    request,
  );
  request = wish;
  const preferences = preferencesOf(identity.user);
  const tracks = chooseTracks({
    streams: file.streams,
    user: identity.user,
    saved: ctx.store.watching.get(identity.user.id, item.id),
    requested: request,
    fallbackLanguage: ctx.config.METADATA_LANGUAGE,
  });
  let decision = decidePlayback(
    file,
    file.streams,
    { ...request, ...tracks },
    {
      canCopyVideo: ctx.playback.canCopyVideo(file.id),
      hevc: await ctx.playback.hevcOutput(),
      bitrateLimit: limit,
      dialogBoost: preferences.dialogBoost,
      normalizeVolume: preferences.normalizeVolume,
    },
  );
  // Eine vorab umgewandelte Fassung erspart das Umrechnen beim Zuschauen.
  const version =
    useVersions && decision.method === 'transcode'
      ? pickForWeb(ctx.versions.ready(file), request, {
          audioIndex: tracks.audioIndex,
          bitrateLimit: limit,
          needsLive:
            preferences.dialogBoost ||
            preferences.normalizeVolume ||
            decision.plan?.video.burnSubtitleIndex !== undefined,
        })
      : undefined;
  if (version) {
    decision = {
      method: 'direct',
      reasons: [
        `Eine vorab umgewandelte Fassung (${version.profile}) läuft ohne Umrechnen.`,
      ],
    };
  }
  const hls = decision.plan
    ? await ctx.playback.openHls(sessionKey, decision.plan)
    : undefined;
  return {
    file,
    timeline,
    startMs,
    offsetMs,
    tracks,
    decision,
    hlsId: hls?.id,
    version,
  };
}

/** Bei mehreren Teilen entscheidet die Stelle, welche Datei läuft. */
function choosePart(
  ctx: AppContext,
  item: ListedItem,
  file: MediaFile,
  request: PlayRequest,
) {
  const timeline = timelineOf(ctx.store.files.ofItem(item.id), file);
  const wanted = request.startMs ?? item.position_ms;
  if (!timeline) {
    return {
      file,
      timeline,
      startMs: wanted,
      offsetMs: 0,
      wish: request,
    };
  }
  let ms = Math.min(wanted, timeline.durationMs - 1);
  const named = timeline.parts.find((part) => part.file.id === request.fileId);
  // Wer gezielt einen späteren Teil wählt, beginnt dort.
  if (
    request.startMs === undefined &&
    named &&
    named.offsetMs > 0 &&
    partAt(timeline, ms) !== named
  ) {
    ms = named.offsetMs;
  }
  const part = partAt(timeline, ms);
  let wish = request;
  if (named && named !== part) {
    const other = (index: number | undefined) =>
      matchTrack(named.file.streams, part.file.streams, index);
    const audioIndex = other(request.audioIndex);
    const subtitleIndex = other(request.subtitleIndex);
    const { audioIndex: _a, subtitleIndex: _s, ...rest } = request;
    wish = {
      ...rest,
      ...(audioIndex !== undefined && { audioIndex }),
      ...(subtitleIndex !== undefined && { subtitleIndex }),
    };
  }
  return {
    file: part.file,
    timeline,
    startMs: ms - part.offsetMs,
    offsetMs: part.offsetMs,
    wish,
  };
}

function describe(
  ctx: AppContext,
  item: ListedItem,
  file: MediaFile,
  timeline: Timeline | undefined,
  offsetMs: number,
) {
  const light = ctx.store.files.light(file.id);
  const trickplay = ctx.store.files.trickplayOf(file.id);
  return {
    file: toApiFile(file),
    chapters: file.chapters,
    segments: ctx.store.files.segments(file.id).map(toApiSegment),
    durationMs: file.durationMs || (item.runtime_ms ?? 0),
    // Die Lichtspur eines einzelnen Teils passt nicht auf die Zeitleiste.
    ...(!timeline && light && { lightTrack: toApiLight(light) }),
    ...(trickplay && { trickplay: toApiTrickplay(file.id, trickplay) }),
    ...(timeline && {
      ...toApiTimeline(ctx.store.files, timeline),
      durationMs: timeline.durationMs,
      offsetMs,
    }),
  };
}

function neighbours(ctx: AppContext, item: ListedItem, identity: Identity) {
  if (item.type !== 'episode') return {};
  const around = ctx.store.watching.neighbours(item.id);
  const card = (id: string | undefined) =>
    id ? cardsById(ctx, [id], identity.viewer)[0] : undefined;
  const previous = card(around.previous);
  const next = card(around.next);
  return { ...(previous && { previous }), ...(next && { next }) };
}

function trailers(
  ctx: AppContext,
  item: ListedItem,
  identity: Identity,
  count: number,
): CardItem[] {
  if (count <= 0) return [];
  const { viewer } = identity;
  const found = ctx.store.items
    .list({ types: ['extra'] }, viewer)
    .filter(
      (extra) =>
        extra.extra_kind === 'trailer' &&
        extra.parent_id !== null &&
        extra.parent_id !== item.id,
    );
  // Werbung für Gesehenes braucht niemand.
  const unseen = new Set(
    ctx.store.items
      .list({ types: ['movie'], played: false }, viewer)
      .map((movie) => movie.id),
  );
  const fresh = found.filter((extra) => unseen.has(extra.parent_id ?? ''));
  return toCards(
    ctx,
    dailyShuffle(fresh, `${identity.user.id}${item.id}`).slice(0, count),
  );
}

export function playRoutes(app: FastifyInstance, ctx: AppContext): void {
  const tickets = new Map<string, Ticket>();
  const signer = createCastSigner();
  const prune = () => {
    const before = Date.now() - FORGET_MS;
    for (const [id, ticket] of tickets) {
      if (ticket.touchedAt < before) tickets.delete(id);
    }
  };

  ctx.events.on((event) => {
    if (event.type !== 'stopped') return;
    const ticket = tickets.get(event.sessionId);
    if (!ticket || ticket.userId !== event.userId) return;
    ticket.stopped = { ...(event.message && { message: event.message }) };
    // Dieselbe Umwandlung gehört auch älteren Vorstellungen dieses Geräts.
    if (ticket.hlsId) {
      ctx.playback.closeHls(ticket.hlsId).catch((error: unknown) => {
        ctx.log.warn({ err: error }, 'Umwandlung nicht beendet');
      });
    }
  });

  app.post('/api/play/:itemId', async (request): Promise<PlayTicket> => {
    const identity = ctx.auth.requireUser(request);
    const item = playable(ctx, idParam(request, 'itemId'), identity);
    ctx.limits.check(identity.user);
    const input = parse(playSchema, request.body);
    const { capabilities, cast, ...rest } = input;
    // Ein Schlüssel hat keine Anmeldung, an der die Adressen hängen könnten.
    if (cast && identity.apiKey) {
      throw new ForbiddenError('Das geht nicht mit einem API-Schlüssel.');
    }
    const { maxHeight, ...caps } = capabilities;
    const wish: PlayRequest = {
      ...Object.fromEntries(
        Object.entries(rest).filter(([, value]) => value !== undefined),
      ),
      capabilities: cast
        ? CAST_CAPABILITIES
        : { ...caps, ...(maxHeight && { maxHeight }) },
    };
    const sessionId = newId();
    // Ein Gerät hält je Datei nur eine Umwandlung offen.
    const key = `${cast ? 'cast' : 'web'}:${identity.session.id}:${item.id}`;
    const limit = bitrateLimit(identity.user, isRemote(request));
    const {
      file,
      timeline,
      startMs,
      offsetMs,
      tracks,
      decision,
      hlsId,
      version,
    } = await prepare(ctx, identity, item, wish, key, limit, !cast);
    prune();
    tickets.set(sessionId, {
      userId: identity.user.id,
      itemId: item.id,
      fileId: file.id,
      method: decision.method,
      reasons: decision.reasons,
      ...(hlsId && { hlsId }),
      started: false,
      touchedAt: Date.now(),
    });
    if (file.analyzedAt === null) ctx.library.prioritizeAnalysis(file.id);
    const [card] = toCards(ctx, [item]);
    if (!card) throw new NotFoundError();
    const playTicket: PlayTicket = {
      sessionId,
      item: card,
      ...describe(ctx, item, file, timeline, offsetMs),
      method: decision.method,
      reasons: decision.reasons,
      url: hlsId
        ? `/api/hls/${hlsId}/index.m3u8`
        : version
          ? `/api/versions/${version.id}/stream`
          : `/api/stream/${file.id}`,
      isHls: hlsId !== undefined,
      mime: hlsId
        ? 'application/vnd.apple.mpegurl'
        : videoMime(version ? 'mp4' : file.container),
      ...(version && { version: version.profile }),
      startMs,
      ...(tracks.audioIndex !== undefined && {
        audioIndex: tracks.audioIndex,
      }),
      subtitleIndex: tracks.subtitleIndex,
      ...neighbours(ctx, item, identity),
      ...(limit && { maxBitrate: limit }),
    };
    if (!cast) return playTicket;

    const length = Math.min(12 * HOUR_MS, 2 * file.durationMs);
    const base = `/api/cast/${signer.sign({
      playId: sessionId,
      userId: identity.user.id,
      loginId: identity.session.id,
      itemId: item.id,
      fileId: file.id,
      expiresAt: Date.now() + Math.max(2 * HOUR_MS, length),
    })}`;
    return {
      ...playTicket,
      url: hlsId ? `${base}/hls/index.m3u8` : `${base}/video`,
      ...(posterOf(ctx, item) && { image: `${base}/image` }),
      file: {
        ...playTicket.file,
        subtitles: playTicket.file.subtitles.map((track) =>
          track.url
            ? { ...track, url: `${base}/subtitles/${String(track.index)}.vtt` }
            : track,
        ),
      },
    };
  });

  castRoutes(app, ctx, signer, (id) => tickets.get(id));

  const report = async (
    request: FastifyRequest,
    event: 'progress' | 'stop',
  ) => {
    const identity = ctx.auth.requireUser(request);
    const id = idParam(request);
    const ticket = tickets.get(id);
    if (!ticket || ticket.userId !== identity.user.id) {
      throw new NotFoundError('Diese Vorstellung ist schon zu Ende.');
    }
    let body = request.body;
    // navigator.sendBeacon schickt reinen Text.
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body) as unknown;
      } catch {
        throw new ValidationError('Die Anfrage war ungültig.');
      }
    }
    const input = parse(progressSchema, body);
    if (ticket.stopped) {
      // Der Stand ist schon gespeichert; hier wird nur noch Bescheid gesagt.
      if (event === 'stop') tickets.delete(id);
      return { ok: true, stopped: ticket.stopped };
    }
    const found = ctx.playback.resolve(ticket.itemId, ticket.fileId);
    if (!found) throw new NotFoundError();
    ticket.touchedAt = Date.now();
    ctx.playback.report({
      identity,
      item: found.item,
      file: found.file,
      playSessionId: id,
      event: event === 'progress' && !ticket.started ? 'start' : event,
      positionMs: input.positionMs,
      paused: input.paused,
      remote: isRemote(request),
      method: ticket.method,
      reasons: ticket.reasons,
      ...(input.audioIndex !== undefined && { audioIndex: input.audioIndex }),
      ...(input.subtitleIndex !== undefined && {
        subtitleIndex: input.subtitleIndex,
      }),
    });
    ticket.started = true;
    // Pausieren zählt nicht.
    if (!input.paused) ctx.limits.count(identity.user);
    if (event === 'progress') {
      const refusal = ctx.limits.refusal(identity.user);
      if (refusal) {
        ctx.playback.terminate(identity.user.id, id, refusal);
        return { ok: true, stopped: { message: refusal } };
      }
    }
    if (event === 'stop') {
      tickets.delete(id);
      // Nach einem Neuladen teilen sich alte und neue Vorstellung die Umwandlung.
      const shared = [...tickets.values()].some(
        (other) => other.hlsId === ticket.hlsId,
      );
      if (ticket.hlsId && !shared) await ctx.playback.closeHls(ticket.hlsId);
    }
    return { ok: true };
  };
  app.post('/api/play/session/:id/progress', (r) => report(r, 'progress'));
  app.post('/api/play/session/:id/stop', (r) => report(r, 'stop'));

  app.get('/api/intro', (request) => {
    const identity = ctx.auth.requireUser(request);
    const { itemId } = parse(z.object({ itemId: idSchema }), request.query);
    const item = playable(ctx, itemId, identity);
    const preferences = preferencesOf(identity.user);
    // Beim Weiterschauen ist der Saal schon dunkel.
    const fresh = item.position_ms === 0;
    const intro =
      fresh &&
      (preferences.introBeforePlay === 'always' ||
        (preferences.introBeforePlay === 'movies' && item.type === 'movie'));
    return {
      intro,
      trailers:
        fresh && item.type === 'movie'
          ? trailers(ctx, item, identity, preferences.trailersBeforeMovie)
          : [],
    };
  });
}
