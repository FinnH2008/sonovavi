/** PlaybackInfo: was die App mit welcher Datei anfangen kann. */
import type {
  MediaSourceInfo,
  PlaybackInfoResponse,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { newId, normalizeId, NotFoundError } from '@sonovavi/core';
import { bitrateLimit, type MediaFile } from '@sonovavi/db';
import {
  decideStream,
  defaultTracks,
  parseDeviceProfile,
  selectAudio,
  sourceFiles,
  sourceIdOf,
  toMediaSource,
  type DeviceProfile,
  type StreamDecision,
  type SubtitleDelivery,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import { sourceAudioIndex, versionForApp } from './versions.js';
import { findPlayable, trackPreferences } from './data.js';
import { bodyOf, clientInfo, idParam, queryOf, subjectOf } from './http.js';
import { grantAddress, type PlayState } from './state.js';
import { isRemote } from '../network.js';

interface Wishes {
  maxBitrate?: number;
  audioIndex?: number;
  subtitleIndex?: number;
  sourceId?: string;
  profile?: DeviceProfile;
  enableDirectPlay: boolean;
  enableDirectStream: boolean;
  enableTranscoding: boolean;
  allowVideoStreamCopy: boolean;
  allowAudioStreamCopy: boolean;
}

/** Körper vor Suchparameter, so macht es auch der Jellyfin-Server. */
function wishesOf(request: FastifyRequest): Wishes {
  const body = bodyOf(request);
  const query = queryOf(request);
  const read = (name: string): unknown => body[name] ?? query.str(name);
  const number = (name: string) => {
    const value = read(name);
    return value === undefined || value === null || value === ''
      ? undefined
      : Number.isFinite(Number(value))
        ? Number(value)
        : undefined;
  };
  const flag = (name: string) =>
    String(read(name) ?? 'true').toLowerCase() !== 'false';
  const maxBitrate = number('maxstreamingbitrate');
  const audioIndex = number('audiostreamindex');
  const subtitleIndex = number('subtitlestreamindex');
  const sourceId = read('mediasourceid');
  const profile = parseDeviceProfile(body.deviceprofile);
  return {
    ...(maxBitrate && { maxBitrate }),
    ...(audioIndex !== undefined && { audioIndex }),
    ...(subtitleIndex !== undefined && { subtitleIndex }),
    ...(typeof sourceId === 'string' &&
      sourceId && { sourceId: normalizeId(sourceId) }),
    ...(profile && { profile }),
    enableDirectPlay: flag('enabledirectplay'),
    enableDirectStream: flag('enabledirectstream'),
    enableTranscoding: flag('enabletranscoding'),
    allowVideoStreamCopy: flag('allowvideostreamcopy'),
    allowAudioStreamCopy: flag('allowaudiostreamcopy'),
  };
}

function transcodingUrl(input: {
  itemId: string;
  sourceId: string;
  playSessionId: string;
  deviceId: string;
  token: string;
  decision: StreamDecision;
}): string {
  const { decision } = input;
  const hls = decision.hls;
  const query = new URLSearchParams({
    DeviceId: input.deviceId,
    MediaSourceId: input.sourceId,
    PlaySessionId: input.playSessionId,
    api_key: input.token,
    VideoCodec: hls?.video.codec ?? 'copy',
    AudioCodec: hls?.audio.codec ?? 'copy',
    ...(decision.audioIndex !== undefined && {
      AudioStreamIndex: String(decision.audioIndex),
    }),
    ...(decision.subtitleIndex >= 0 && {
      SubtitleStreamIndex: String(decision.subtitleIndex),
      SubtitleMethod:
        decision.subtitles.get(decision.subtitleIndex)?.method ?? 'Encode',
    }),
    TranscodeReasons: decision.reasons.join(','),
  });
  return `/videos/${input.itemId}/master.m3u8?${query.toString()}`;
}

export function playbackRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  state: PlayState,
): void {
  const handler = async (
    request: FastifyRequest,
  ): Promise<PlaybackInfoResponse> => {
    const body = bodyOf(request);
    const who = subjectOf(
      ctx,
      request,
      typeof body.userid === 'string' ? body.userid : undefined,
    );
    const playable = await findPlayable(ctx, idParam(request), who.viewer);
    if (!playable) throw new NotFoundError();
    ctx.limits.check(who.identity.user);
    const { item, files } = playable;
    const wishes = wishesOf(request);
    // Wer eine Fassung nennt, meint ihre Quelle und zählt ihre Spuren.
    const named = wishes.sourceId
      ? ctx.versions.get(wishes.sourceId)
      : undefined;
    if (named && wishes.audioIndex !== undefined) {
      wishes.audioIndex = sourceAudioIndex(named, wishes.audioIndex);
    }
    const candidates = wishes.sourceId
      ? files.filter((file) =>
          named
            ? file.id === named.file_id
            : sourceIdOf(item.id, file, files) === wishes.sourceId,
        )
      : sourceFiles(files);
    const playSessionId = newId();
    const info = clientInfo(request);
    const token = info.token ?? '';
    const remembered = ctx.store.watching.get(who.user.id, item.id);
    const hevc = await ctx.playback.hevcOutput();
    // Der Vorspann ist kurz und zählt nicht gegen die Grenze.
    const limit = playable.intro
      ? undefined
      : bitrateLimit(who.identity.user, isRemote(request));

    const toSource = (file: MediaFile, first: boolean): MediaSourceInfo => {
      const sourceId = sourceIdOf(item.id, file, files);
      const defaults = defaultTracks(
        file,
        trackPreferences(who.user),
        remembered && {
          audio: remembered.audio_index,
          subtitle: remembered.subtitle_index,
        },
      );
      // Gewählte Spurnummern meinen nur die verlangte (oder erste) Datei.
      const audioIndex = (first && wishes.audioIndex) || defaults.audio;
      const subtitleIndex =
        (first ? wishes.subtitleIndex : undefined) ?? defaults.subtitle;
      const asked =
        wishes.maxBitrate ?? wishes.profile?.maxStreamingBitrate ?? Infinity;
      const maxBitrate = limit ? Math.min(limit, asked) : wishes.maxBitrate;
      const audio = selectAudio(file, audioIndex);
      // Unkomprimierter Ton würde die Grenze allein sprengen.
      const heavyAudio = limit && (audio?.bitrate ?? Infinity) > 640_000;
      const options = {
        ...(audioIndex !== undefined && { audioIndex }),
        subtitleIndex,
        ...(maxBitrate && { maxBitrate }),
        preferHevc: hevc,
        enableDirectPlay: wishes.enableDirectPlay,
        enableDirectStream: wishes.enableDirectStream,
        enableTranscoding: wishes.enableTranscoding,
        allowVideoStreamCopy: wishes.allowVideoStreamCopy,
        allowAudioStreamCopy: wishes.allowAudioStreamCopy && !heavyAudio,
        canCopyVideo: ctx.playback.canCopyVideo(file.id),
      };
      let decision = decideStream(file, wishes.profile, options);
      // Statt beim Zuschauen umzurechnen, läuft die passende Fassung.
      const ready =
        !decision.directPlay && !playable.intro && wishes.enableDirectPlay
          ? versionForApp(ctx, file, wishes.profile, options)
          : undefined;
      let shown = file;
      let id = sourceId;
      if (ready) {
        decision = ready.decision;
        shown = ready.file;
        id = ready.version.id;
      }
      const deliveries = new Map<number, SubtitleDelivery>(
        [...decision.subtitles].map(([index, plan]) => [
          index,
          {
            method: plan.method,
            ...(plan.format && {
              url: `/Videos/${item.id}/${id}/Subtitles/${index}/0/Stream.${plan.format}?api_key=${token}`,
            }),
          },
        ]),
      );
      const { hls } = decision;
      state.remember(playSessionId, id, {
        userId: who.identity.user.id,
        itemId: item.id,
        reasons: decision.reasons,
        limit,
        subtitleIndex: decision.subtitleIndex,
        playlistSubtitles: hls?.subtitlesInPlaylist
          ? [...decision.subtitles]
              .filter(([, plan]) => plan.method === 'Hls')
              .map(([index]) => index)
          : [],
        ...(hls && {
          plan: {
            file,
            ...(decision.audioIndex !== undefined && {
              audioIndex: decision.audioIndex,
            }),
            video: hls.video,
            audio: hls.audio,
            segmentType: hls.segmentType,
          },
        }),
      });
      return {
        ...toMediaSource(shown, {
          id,
          defaults: {
            ...(decision.audioIndex !== undefined && {
              audio: decision.audioIndex,
            }),
            subtitle: decision.subtitleIndex,
          },
          deliveries,
        }),
        // Ohne diese Angabe fragt die Weboberfläche Intro und Abspann gar nicht ab.
        HasSegments: ctx.store.files.segments(file.id).length > 0,
        SupportsDirectPlay: decision.directPlay,
        SupportsDirectStream: decision.directStream,
        SupportsTranscoding: decision.directPlay
          ? wishes.enableTranscoding
          : decision.transcoding,
        ...(hls && {
          TranscodingUrl: transcodingUrl({
            itemId: item.id,
            sourceId: id,
            playSessionId,
            deviceId: info.deviceId,
            token,
            decision,
          }),
          TranscodingSubProtocol: 'hls' as const,
          TranscodingContainer: hls.segmentType,
        }),
      };
    };

    const sources = candidates.map((file, index) =>
      toSource(file, index === 0),
    );
    state.grant(grantAddress(request), item.id, who.identity.user.id);
    return {
      MediaSources: sources,
      PlaySessionId: playSessionId,
      ...(sources.length === 0 && { ErrorCode: 'NoCompatibleStream' as const }),
    };
  };

  app.get('/Items/:id/PlaybackInfo', handler);
  app.post('/Items/:id/PlaybackInfo', handler);
}
