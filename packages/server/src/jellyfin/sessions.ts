/** Sitzungen, Fortschrittsmeldungen und Fernsteuerung. */
import type {
  GeneralCommandType,
  MediaType,
  PlayMethod,
  SessionInfoDto,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ForbiddenError,
  newId,
  normalizeId,
  NotFoundError,
  ValidationError,
} from '@sonovavi/core';
import type { SessionRow, UserRow } from '@sonovavi/db';
import { fromTicks, isoDate, toTicks } from '@sonovavi/jellyfin';
import type { AppContext, Identity, NowPlayingEntry } from '../context.js';
import { findPlayable, mapContext, sourceFile, toDtos } from './data.js';
import { bodyOf, identityOf, lowerKeys, param, queryOf } from './http.js';
import type { PlayState } from './state.js';
import { sourceAudioIndex, sourceFileId } from './versions.js';
import { timelineOf } from '../playback/parts.js';
import { isRemote } from '../network.js';

const COMMANDS: readonly GeneralCommandType[] = [
  'MoveUp',
  'MoveDown',
  'MoveLeft',
  'MoveRight',
  'PageUp',
  'PageDown',
  'PreviousLetter',
  'NextLetter',
  'ToggleOsd',
  'ToggleContextMenu',
  'Select',
  'Back',
  'TakeScreenshot',
  'SendKey',
  'SendString',
  'GoHome',
  'GoToSettings',
  'VolumeUp',
  'VolumeDown',
  'Mute',
  'Unmute',
  'ToggleMute',
  'SetVolume',
  'SetAudioStreamIndex',
  'SetSubtitleStreamIndex',
  'ToggleFullscreen',
  'DisplayContent',
  'GoToSearch',
  'DisplayMessage',
  'SetRepeatMode',
  'ChannelUp',
  'ChannelDown',
  'Guide',
  'ToggleStats',
  'PlayMediaSource',
  'PlayTrailers',
  'SetShuffleQueue',
  'PlayState',
  'PlayNext',
  'ToggleOsdMenu',
  'Play',
  'SetMaxStreamingBitrate',
  'SetPlaybackOrder',
];
const MEDIA_TYPES: readonly MediaType[] = [
  'Unknown',
  'Video',
  'Audio',
  'Photo',
  'Book',
];

const PLAY_METHODS: Record<NowPlayingEntry['method'], PlayMethod> = {
  direct: 'DirectPlay',
  remux: 'DirectStream',
  transcode: 'Transcode',
};

/** Nur bekannte Werte: die Apps brechen bei unbekannten das Lesen ab. */
function known<T extends string>(values: readonly T[], input: unknown): T[] {
  const list = Array.isArray(input)
    ? input.map(String)
    : typeof input === 'string'
      ? input.split(',')
      : [];
  return list.flatMap(
    (entry) =>
      values.find((v) => v.toLowerCase() === entry.trim().toLowerCase()) ?? [],
  );
}

function capabilitiesFrom(input: Record<string, unknown>) {
  const flag = (value: unknown, fallback: boolean) =>
    value === undefined ? fallback : String(value).toLowerCase() === 'true';
  return {
    PlayableMediaTypes: known(MEDIA_TYPES, input.playablemediatypes),
    SupportedCommands: known(COMMANDS, input.supportedcommands),
    SupportsMediaControl: flag(input.supportsmediacontrol, false),
    SupportsPersistentIdentifier: flag(
      input.supportspersistentidentifier,
      true,
    ),
  };
}

export function toSession(
  ctx: AppContext,
  session: SessionRow,
  user: UserRow,
  playing?: NowPlayingEntry,
): SessionInfoDto {
  const capabilities = capabilitiesFrom(
    lowerKeys(ctx.live.capabilities(session.id)),
  );
  const viewer = ctx.auth.viewerOf(user);
  const [item] = playing
    ? toDtos(
        ctx,
        viewer,
        ctx.store.items.getMany([playing.item.id], viewer),
        mapContext(ctx, user, []),
      )
    : [];
  return {
    Id: session.id,
    ServerId: ctx.serverId,
    UserId: user.id,
    UserName: user.name,
    Client: session.client,
    DeviceName: session.device_name,
    DeviceId: session.device_id,
    ApplicationVersion: session.app_version,
    ...(session.remote_ip && { RemoteEndPoint: session.remote_ip }),
    LastActivityDate: isoDate(session.last_seen_at),
    LastPlaybackCheckIn: isoDate(playing?.updatedAt ?? 0),
    IsActive: true,
    Capabilities: capabilities,
    PlayableMediaTypes: capabilities.PlayableMediaTypes,
    SupportedCommands: capabilities.SupportedCommands,
    SupportsMediaControl: capabilities.SupportsMediaControl,
    SupportsRemoteControl:
      capabilities.SupportsMediaControl && ctx.live.isConnected(session.id),
    HasCustomDeviceName: false,
    AdditionalUsers: [],
    NowPlayingQueue: [],
    PlayState: {
      CanSeek: playing !== undefined,
      IsPaused: playing?.paused ?? false,
      IsMuted: false,
      RepeatMode: 'RepeatNone',
      PlaybackOrder: 'Default',
      PlayMethod: PLAY_METHODS[playing?.method ?? 'direct'],
      ...(playing && {
        PositionTicks: toTicks(playing.positionMs),
        ...(playing.audioIndex !== undefined && {
          AudioStreamIndex: playing.audioIndex,
        }),
        ...(playing.subtitleIndex !== undefined && {
          SubtitleStreamIndex: playing.subtitleIndex,
        }),
      }),
    },
    ...(item && { NowPlayingItem: item }),
  };
}

/** Die eigenen Sitzungen, für Verwaltende alle. */
export function listSessions(
  ctx: AppContext,
  identity: Identity,
): SessionInfoDto[] {
  const playing = new Map(
    ctx.playback
      .nowPlaying()
      .map((entry) => [entry.identity.session.id, entry]),
  );
  const users = new Map(ctx.store.users.list().map((u) => [u.id, u]));
  return ctx.store.users
    .listSessions(identity.user.is_admin ? undefined : identity.user.id)
    .flatMap((session) => {
      const user = users.get(session.user_id);
      return user
        ? [toSession(ctx, session, user, playing.get(session.id))]
        : [];
    });
}

export function sessionRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  state: PlayState,
): void {
  const done = { status: 204 } as const;

  // Beendet die Verwaltung eine Wiedergabe, endet auch ihre Umwandlung.
  ctx.events.on((event) => {
    if (event.type !== 'stopped') return;
    const sources = state.sources(event.sessionId);
    if (!sources.some((source) => source.userId === event.userId)) return;
    for (const source of sources) {
      if (source.hlsId) {
        ctx.playback.closeHls(source.hlsId).catch((error: unknown) => {
          ctx.log.warn({ err: error }, 'Umwandlung nicht beendet');
        });
      }
    }
    state.forget(event.sessionId);
  });

  app.get('/Sessions', (request) => {
    const identity = identityOf(ctx, request);
    const query = queryOf(request);
    const deviceId = query.str('deviceid');
    const controllable = query.str('controllablebyuserid');
    const within = query.int('activewithinseconds');
    return listSessions(ctx, identity)
      .filter((session) => !deviceId || session.DeviceId === deviceId)
      .filter(
        (session) =>
          !within ||
          Date.parse(session.LastActivityDate ?? '') >=
            Date.now() - within * 1000,
      )
      .filter((session) => !controllable || session.SupportsRemoteControl);
  });

  const capabilities = (
    request: FastifyRequest,
    input: Record<string, unknown>,
  ) => {
    const identity = identityOf(ctx, request);
    ctx.live.setCapabilities(identity.session.id, capabilitiesFrom(input));
  };
  app.post('/Sessions/Capabilities', (request, reply) => {
    const query = queryOf(request);
    capabilities(request, {
      playablemediatypes: query.list('playablemediatypes'),
      supportedcommands: query.list('supportedcommands'),
      supportsmediacontrol: query.str('supportsmediacontrol'),
      supportspersistentidentifier: query.str('supportspersistentidentifier'),
    });
    return reply.code(done.status).send();
  });
  app.post('/Sessions/Capabilities/Full', (request, reply) => {
    capabilities(request, bodyOf(request));
    return reply.code(done.status).send();
  });

  app.post('/Sessions/Logout', (request, reply) => {
    const identity = identityOf(ctx, request);
    ctx.store.users.deleteSession(identity.session.token_hash);
    return reply.code(done.status).send();
  });
  app.post('/Sessions/Viewing', (request, reply) => {
    identityOf(ctx, request);
    return reply.code(done.status).send();
  });

  const report = async (
    request: FastifyRequest,
    event: 'start' | 'progress' | 'stop',
    input: Record<string, unknown>,
  ) => {
    const identity = identityOf(ctx, request);
    const itemId = normalizeId(String(input.itemid ?? ''));
    const playable = await findPlayable(ctx, itemId, identity.viewer);
    if (!playable) throw new NotFoundError();
    // Der Vorspann hinterlässt keine Spuren.
    if (playable.intro) return;
    const sourceId = normalizeId(String(input.mediasourceid ?? ''));
    const file = sourceFile(playable, sourceFileId(ctx, sourceId) || undefined);
    if (!file) throw new NotFoundError();
    const playSessionId =
      String(input.playsessionid ?? '') ||
      `${identity.session.device_id}:${playable.item.id}`;
    const source = state.source(playSessionId, sourceId || playable.item.id);
    const ticks = Number(input.positionticks);
    const running = ctx.playback
      .nowPlaying()
      .find((entry) => entry.playSessionId === playSessionId);
    // Apps melden die Stelle in der Datei, gemerkt ist die im ganzen Film.
    const offsetMs =
      timelineOf(ctx.store.files.ofItem(playable.item.id), file)?.parts.find(
        (part) => part.file.id === file.id,
      )?.offsetMs ?? 0;
    const positionMs = Number.isFinite(ticks)
      ? fromTicks(ticks)
      : Math.max(
          0,
          (running?.positionMs ?? playable.item.position_ms) - offsetMs,
        );
    const claimed = String(input.playmethod ?? '').toLowerCase();
    const method =
      claimed === 'transcode'
        ? source?.plan?.video.mode === 'copy'
          ? 'remux'
          : 'transcode'
        : claimed === 'directstream'
          ? 'remux'
          : 'direct';
    const track = (value: unknown) =>
      typeof value === 'number' ? value : undefined;
    const reported = track(input.audiostreamindex);
    // Fassungen zählen ihre Tonspuren anders; gemerkt wird die der Quelle.
    const version = ctx.versions.get(sourceId);
    const audioIndex =
      version && reported !== undefined
        ? sourceAudioIndex(version, reported)
        : reported;
    const subtitleIndex = track(input.subtitlestreamindex);
    ctx.playback.report({
      identity,
      item: playable.item,
      file,
      playSessionId,
      event,
      positionMs,
      paused: input.ispaused === true,
      remote: isRemote(request),
      method,
      ...(source && { reasons: source.reasons }),
      ...(audioIndex !== undefined && { audioIndex }),
      ...(subtitleIndex !== undefined && { subtitleIndex }),
    });
    // Pausieren zählt nicht.
    if (input.ispaused !== true) ctx.limits.count(identity.user);
    const refusal =
      event === 'stop' ? undefined : ctx.limits.refusal(identity.user);
    if (refusal) {
      ctx.playback.terminate(identity.user.id, playSessionId, refusal);
      ctx.live.send(identity.session.id, {
        MessageType: 'GeneralCommand',
        Data: {
          Name: 'DisplayMessage',
          Arguments: { Header: ctx.config.APP_NAME, Text: refusal },
        },
      });
      ctx.live.send(identity.session.id, {
        MessageType: 'Playstate',
        Data: { Command: 'Stop' },
      });
    }
    if (event === 'stop') await closeStreams(playSessionId);
  };

  const closeStreams = async (playSessionId: string) => {
    for (const source of state.sources(playSessionId)) {
      if (source.hlsId) await ctx.playback.closeHls(source.hlsId);
    }
    state.forget(playSessionId);
  };

  const reports = [
    ['/Sessions/Playing', 'start'],
    ['/Sessions/Playing/Progress', 'progress'],
    ['/Sessions/Playing/Stopped', 'stop'],
  ] as const;
  for (const [url, event] of reports) {
    app.post(url, async (request, reply) => {
      await report(request, event, bodyOf(request));
      return reply.code(done.status).send();
    });
  }
  // Ältere Clients melden über den Pfad.
  const legacy = [
    ['POST', '/Users/:userId/PlayingItems/:id', 'start'],
    ['POST', '/Users/:userId/PlayingItems/:id/Progress', 'progress'],
    ['DELETE', '/Users/:userId/PlayingItems/:id', 'stop'],
  ] as const;
  for (const [method, url, event] of legacy) {
    app.route({
      method,
      url,
      handler: async (request, reply) => {
        const query = queryOf(request);
        await report(request, event, {
          itemid: param(request, 'id'),
          mediasourceid: query.str('mediasourceid'),
          playsessionid: query.str('playsessionid'),
          positionticks: query.str('positionticks'),
          ispaused: query.bool('ispaused'),
          playmethod: query.str('playmethod'),
          audiostreamindex: query.int('audiostreamindex'),
          subtitlestreamindex: query.int('subtitlestreamindex'),
        });
        return reply.code(done.status).send();
      },
    });
  }

  app.post('/Sessions/Playing/Ping', (request, reply) => {
    const identity = identityOf(ctx, request);
    const id = queryOf(request).str('playsessionid') ?? '';
    for (const source of state.sources(id)) {
      if (source.userId === identity.user.id && source.hlsId) {
        ctx.playback.getHls(source.hlsId)?.touch();
      }
    }
    return reply.code(done.status).send();
  });

  // Fernsteuerung --------------------------------------------------------------
  const target = (request: FastifyRequest) => {
    const identity = identityOf(ctx, request);
    const id = normalizeId(param(request, 'id'));
    const session = ctx.store.users
      .listSessions(identity.user.is_admin ? undefined : identity.user.id)
      .find((entry) => entry.id === id);
    if (!session) throw new ForbiddenError();
    return { identity, session };
  };
  const relay = (
    request: FastifyRequest,
    type: 'Play' | 'Playstate' | 'GeneralCommand',
    data: Record<string, unknown>,
  ) => {
    const { identity, session } = target(request);
    const sent = ctx.live.send(session.id, {
      MessageType: type,
      Data: { ...data, ControllingUserId: identity.user.id },
    });
    if (!sent) throw new NotFoundError('Das Gerät ist gerade nicht verbunden.');
  };

  app.post('/Sessions/:id/Playing', (request, reply) => {
    const query = queryOf(request);
    const command = query.str('playcommand') ?? 'PlayNow';
    const itemIds = query.ids('itemids');
    if (!itemIds.length) throw new ValidationError('Es fehlt ein Titel.');
    const numbers: [string, number | undefined][] = [
      ['StartPositionTicks', query.int('startpositionticks')],
      ['AudioStreamIndex', query.int('audiostreamindex')],
      ['SubtitleStreamIndex', query.int('subtitlestreamindex')],
      ['StartIndex', query.int('startindex')],
    ];
    relay(request, 'Play', {
      ItemIds: itemIds,
      PlayCommand: command,
      ...(query.str('mediasourceid') && {
        MediaSourceId: query.str('mediasourceid'),
      }),
      ...Object.fromEntries(numbers.filter(([, v]) => v !== undefined)),
    });
    return reply.code(done.status).send();
  });
  app.post('/Sessions/:id/Playing/:command', (request, reply) => {
    const seek = queryOf(request).int('seekpositionticks');
    relay(request, 'Playstate', {
      Command: param(request, 'command'),
      ...(seek !== undefined && { SeekPositionTicks: seek }),
    });
    return reply.code(done.status).send();
  });
  const general = (
    request: FastifyRequest,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const [command] = known(COMMANDS, [name]);
    if (!command) throw new ValidationError('Diesen Befehl gibt es nicht.');
    relay(request, 'GeneralCommand', {
      Name: command,
      Arguments: args,
      Id: newId(),
    });
  };
  for (const url of [
    '/Sessions/:id/Command/:command',
    '/Sessions/:id/System/:command',
  ]) {
    app.post(url, (request, reply) => {
      general(request, param(request, 'command'));
      return reply.code(done.status).send();
    });
  }
  app.post('/Sessions/:id/Command', (request, reply) => {
    const body = bodyOf(request);
    general(request, String(body.name ?? ''), {
      ...(body.arguments as Record<string, unknown> | undefined),
    });
    return reply.code(done.status).send();
  });
  app.post('/Sessions/:id/Message', (request, reply) => {
    const body = bodyOf(request);
    general(request, 'DisplayMessage', {
      Header: String(body.header ?? ''),
      Text: String(body.text ?? ''),
      ...(body.timeoutms !== undefined && {
        TimeoutMs: String(body.timeoutms),
      }),
    });
    return reply.code(done.status).send();
  });
}
