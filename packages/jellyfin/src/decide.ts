import type {
  SubtitleDeliveryMethod,
  TranscodeReason,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { MediaStreamInfo } from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { codecKey, containerKey, csv, listAllows } from './common.js';
import type {
  CodecProfile,
  DeviceProfile,
  ProfileCondition,
  TranscodingProfile,
} from './profile.js';
import { isAnamorphic } from './streams.js';

export interface VideoDecision {
  mode: 'copy' | 'encode';
  codec?: 'h264' | 'hevc' | 'vp9';
  maxHeight?: number;
  bitrate?: number;
  burnSubtitleIndex?: number;
  tonemap?: boolean;
}

export interface AudioDecision {
  mode: 'copy' | 'encode' | 'none';
  codec?: 'aac' | 'opus' | 'ac3';
  channels?: number;
  bitrate?: number;
}

export interface HlsDecision {
  segmentType: 'ts' | 'mp4';
  video: VideoDecision;
  audio: AudioDecision;
  /** Die App nimmt Untertitel als Spur in der Abspielliste. */
  subtitlesInPlaylist: boolean;
}

export interface SubtitlePlan {
  method: SubtitleDeliveryMethod;
  /** Dateiformat bei eigener Auslieferung. */
  format?: 'srt' | 'vtt' | 'ass' | 'ssa' | 'sup';
}

export interface DecideOptions {
  audioIndex?: number;
  /** −1 heißt ohne Untertitel. */
  subtitleIndex?: number;
  maxBitrate?: number;
  enableDirectPlay?: boolean;
  enableDirectStream?: boolean;
  enableTranscoding?: boolean;
  allowVideoStreamCopy?: boolean;
  allowAudioStreamCopy?: boolean;
  /** Kopieren braucht bekannte Schlüsselbilder. */
  canCopyVideo: boolean;
  /** HEVC vor H.264 erzeugen, wenn die App beides nimmt. */
  preferHevc?: boolean;
}

export interface StreamDecision {
  directPlay: boolean;
  directStream: boolean;
  transcoding: boolean;
  reasons: TranscodeReason[];
  audioIndex?: number;
  subtitleIndex: number;
  /** Nur gesetzt, wenn nicht direkt abgespielt wird und umgewandelt werden darf. */
  hls?: HlsDecision;
  subtitles: Map<number, SubtitlePlan>;
}

interface Context {
  file: MediaFile;
  video?: MediaStreamInfo;
  audio?: MediaStreamInfo;
  secondaryAudio: boolean;
}

function propertyValue(
  property: string,
  context: Context,
  target: 'video' | 'audio' | 'container',
): string | number | boolean | undefined {
  const { file, video, audio } = context;
  const stream = target === 'audio' ? audio : video;
  const count = (type: string) =>
    file.streams.filter((entry) => entry.type === type).length;
  switch (property) {
    case 'videoprofile':
      return video?.profile;
    case 'videolevel':
      return video?.level;
    case 'width':
      return video?.width;
    case 'height':
      return video?.height;
    case 'videobitdepth':
      return video?.bitDepth;
    case 'videobitrate':
      return video?.bitrate ?? (file.bitrate || undefined);
    case 'videoframerate':
      return video?.fps;
    case 'videorangetype':
      return video && (video.dynamicRange ?? 'SDR');
    case 'isanamorphic':
      return video && isAnamorphic(video);
    case 'isinterlaced':
      return video?.interlaced ?? false;
    case 'refframes':
      return video?.refFrames;
    case 'videocodectag':
      return video?.codecTag;
    case 'isavc':
      return video && codecKey(video.codec) === 'h264';
    case 'audiochannels':
      return stream?.channels;
    case 'audiobitrate':
      return audio?.bitrate;
    case 'audioprofile':
      return audio?.profile;
    case 'audiosamplerate':
      return audio?.sampleRate;
    case 'audiobitdepth':
      return audio?.bitDepth;
    case 'issecondaryaudio':
      return context.secondaryAudio;
    case 'numaudiostreams':
      return count('audio');
    case 'numvideostreams':
      return count('video');
    case 'numstreams':
      return file.streams.length;
    default:
      return undefined;
  }
}

const squash = (value: string) => value.toLowerCase().replaceAll(' ', '');

function holds(
  condition: ProfileCondition,
  context: Context,
  target: 'video' | 'audio' | 'container',
): boolean {
  const actual = propertyValue(condition.property, context, target);
  if (actual === undefined || actual === '') return !condition.isRequired;
  const value = squash(String(actual));
  switch (condition.condition) {
    case 'Equals':
      return value === squash(condition.value);
    case 'NotEquals':
      return value !== squash(condition.value);
    case 'EqualsAny':
      return condition.value.split('|').map(squash).includes(value);
    case 'LessThanEqual':
      return Number(actual) <= Number(condition.value);
    case 'GreaterThanEqual':
      return Number(actual) >= Number(condition.value);
  }
}

const REASONS: Record<string, TranscodeReason> = {
  videoprofile: 'VideoProfileNotSupported',
  videolevel: 'VideoLevelNotSupported',
  width: 'VideoResolutionNotSupported',
  height: 'VideoResolutionNotSupported',
  videobitdepth: 'VideoBitDepthNotSupported',
  videobitrate: 'VideoBitrateNotSupported',
  videoframerate: 'VideoFramerateNotSupported',
  videorangetype: 'VideoRangeTypeNotSupported',
  isanamorphic: 'AnamorphicVideoNotSupported',
  isinterlaced: 'InterlacedVideoNotSupported',
  refframes: 'RefFramesNotSupported',
  videocodectag: 'VideoCodecTagNotSupported',
  isavc: 'VideoCodecNotSupported',
  audiochannels: 'AudioChannelsNotSupported',
  audiobitrate: 'AudioBitrateNotSupported',
  audioprofile: 'AudioProfileNotSupported',
  audiosamplerate: 'AudioSampleRateNotSupported',
  audiobitdepth: 'AudioBitDepthNotSupported',
  issecondaryaudio: 'SecondaryAudioNotSupported',
  numaudiostreams: 'StreamCountExceedsLimit',
  numvideostreams: 'StreamCountExceedsLimit',
  numstreams: 'StreamCountExceedsLimit',
};

/** Verletzte Bedingungen aller zutreffenden Codec-Profile. */
function codecViolations(
  profiles: readonly CodecProfile[],
  target: 'video' | 'audio',
  codec: string,
  container: string,
  context: Context,
): string[] {
  const wanted = target === 'video' ? 'video' : 'videoaudio';
  return profiles
    .filter(
      (profile) =>
        profile.type === wanted &&
        listAllows(profile.codec, codec, codecKey) &&
        listAllows(profile.container, container, containerKey) &&
        profile.applyConditions.every((entry) => holds(entry, context, target)),
    )
    .flatMap((profile) => profile.conditions)
    .filter((condition) => !holds(condition, context, target))
    .map((condition) => condition.property);
}

const reasonsFor = (properties: readonly string[]) =>
  properties.flatMap((property) => REASONS[property] ?? []);

function directPlayReasons(
  profile: DeviceProfile,
  context: Context,
): TranscodeReason[] {
  const { file, video, audio } = context;
  const videoProfiles = profile.directPlayProfiles.filter(
    (entry) => entry.type === 'video',
  );
  const inContainer = videoProfiles.filter((entry) =>
    listAllows(entry.container, file.container, containerKey),
  );
  const reasons: TranscodeReason[] = [];
  if (inContainer.length === 0) reasons.push('ContainerNotSupported');
  const candidates = inContainer.length ? inContainer : videoProfiles;
  const withVideo = candidates.filter(
    (entry) => !video || listAllows(entry.videoCodec, video.codec, codecKey),
  );
  if (withVideo.length === 0) reasons.push('VideoCodecNotSupported');
  const withAudio = (withVideo.length ? withVideo : candidates).filter(
    (entry) => !audio || listAllows(entry.audioCodec, audio.codec, codecKey),
  );
  if (withAudio.length === 0) reasons.push('AudioCodecNotSupported');

  for (const entry of profile.containerProfiles) {
    if (
      entry.type === 'video' &&
      listAllows(entry.container, file.container, containerKey)
    ) {
      reasons.push(
        ...reasonsFor(
          entry.conditions
            .filter((condition) => !holds(condition, context, 'container'))
            .map((condition) => condition.property),
        ),
      );
    }
  }
  if (video) {
    reasons.push(
      ...reasonsFor(
        codecViolations(
          profile.codecProfiles,
          'video',
          video.codec,
          file.container,
          context,
        ),
      ),
    );
  }
  if (audio) {
    reasons.push(
      ...reasonsFor(
        codecViolations(
          profile.codecProfiles,
          'audio',
          audio.codec,
          file.container,
          context,
        ),
      ),
    );
  }
  return reasons;
}

const FORMATS = {
  subrip: 'srt',
  webvtt: 'vtt',
  ass: 'ass',
  ssa: 'ssa',
  pgssub: 'sup',
} as const;

/** ASS-Schrift lässt sich nur aus ASS selbst verlustfrei ausliefern. */
function externalFormat(
  profile: DeviceProfile,
  stream: MediaStreamInfo,
): SubtitlePlan['format'] | undefined {
  const source = codecKey(stream.codec);
  const offered = profile.subtitleProfiles
    .filter((entry) => entry.method === 'external')
    .map((entry) => codecKey(entry.format));
  if (stream.isTextSubtitle === false) {
    return source === 'pgssub' && offered.includes('pgssub')
      ? 'sup'
      : undefined;
  }
  if (offered.includes(source) && source in FORMATS) {
    return FORMATS[source as keyof typeof FORMATS];
  }
  const other = offered.find(
    (format) => format === 'subrip' || format === 'webvtt',
  );
  return other && FORMATS[other as 'subrip' | 'webvtt'];
}

export function subtitlePlan(
  profile: DeviceProfile | undefined,
  stream: MediaStreamInfo,
  directPlay: boolean,
): SubtitlePlan {
  const text = stream.isTextSubtitle !== false;
  if (!profile) {
    return text ? { method: 'External', format: 'vtt' } : { method: 'Encode' };
  }
  const offers = (method: string, format: string) =>
    profile.subtitleProfiles.some(
      (entry) => entry.method === method && codecKey(entry.format) === format,
    );
  if (
    directPlay &&
    !stream.externalPath &&
    offers('embed', codecKey(stream.codec))
  ) {
    return { method: 'Embed' };
  }
  const format = externalFormat(profile, stream);
  if (format) return { method: 'External', format };
  if (text && offers('hls', 'webvtt')) return { method: 'Hls' };
  return { method: 'Encode' };
}

const SEGMENT_CODECS = {
  ts: {
    video: ['h264', 'hevc'],
    audio: ['aac', 'ac3', 'eac3', 'mp3'],
  },
  mp4: {
    video: ['h264', 'hevc', 'av1', 'vp9'],
    audio: ['aac', 'ac3', 'eac3', 'mp3', 'flac', 'alac', 'opus'],
  },
} as const;

function heightCeiling(
  profile: DeviceProfile,
  codec: string,
  video: MediaStreamInfo,
  maxBitrate: number,
): number {
  const limits = profile.codecProfiles
    .filter(
      (entry) =>
        entry.type === 'video' && listAllows(entry.codec, codec, codecKey),
    )
    .flatMap((entry) => entry.conditions)
    .filter((entry) => entry.condition === 'LessThanEqual')
    .flatMap((entry) => {
      if (entry.property === 'height') return [Number(entry.value)];
      if (entry.property === 'width' && video.width && video.height) {
        return [(Number(entry.value) * video.height) / video.width];
      }
      return [];
    });
  if (maxBitrate <= 1_500_000) limits.push(480);
  else if (maxBitrate <= 4_000_000) limits.push(720);
  else if (maxBitrate <= 12_000_000) limits.push(1080);
  return Math.floor(Math.min(...limits, video.height ?? Infinity) / 2) * 2;
}

function videoBitrate(height: number, budget: number): number {
  const ceiling =
    height > 1440
      ? 40_000_000
      : height > 1080
        ? 24_000_000
        : height > 720
          ? 12_000_000
          : height > 480
            ? 6_000_000
            : 3_000_000;
  return Math.max(400_000, Math.min(ceiling, budget));
}

function decideHls(
  profile: DeviceProfile,
  transcoding: TranscodingProfile,
  context: Context,
  options: DecideOptions,
  maxBitrate: number | undefined,
  burnIndex: number | undefined,
): HlsDecision {
  const { file, video, audio } = context;
  const segmentType = csv(transcoding.container)[0] === 'mp4' ? 'mp4' : 'ts';
  const videoCodecs = csv(transcoding.videoCodec).map(codecKey);
  const audioCodecs = csv(transcoding.audioCodec).map(codecKey);
  const channelLimit = transcoding.maxAudioChannels ?? 8;

  let audioPlan: AudioDecision = { mode: 'none' };
  if (audio) {
    const codec = codecKey(audio.codec);
    const copy =
      options.allowAudioStreamCopy !== false &&
      audioCodecs.includes(codec) &&
      (SEGMENT_CODECS[segmentType].audio as readonly string[]).includes(
        codec,
      ) &&
      (audio.channels ?? 2) <= channelLimit &&
      codecViolations(
        profile.codecProfiles,
        'audio',
        codec,
        segmentType,
        context,
      ).length === 0;
    if (copy) audioPlan = { mode: 'copy' };
    else {
      const target =
        (['aac', 'ac3', 'opus'] as const).find((name) =>
          audioCodecs.includes(name),
        ) ?? 'aac';
      const channels = Math.min(
        audio.channels ?? 2,
        channelLimit,
        target === 'ac3' ? 6 : 8,
      );
      audioPlan = {
        mode: 'encode',
        codec: target,
        channels,
        bitrate: channels > 2 ? 384_000 : 192_000,
      };
    }
  }

  const source = video ? codecKey(video.codec) : 'h264';
  const budget =
    (maxBitrate ?? 60_000_000) - (audioPlan.bitrate ?? audio?.bitrate ?? 0);
  const copyVideo =
    video !== undefined &&
    options.canCopyVideo &&
    options.allowVideoStreamCopy !== false &&
    burnIndex === undefined &&
    videoCodecs.includes(source) &&
    (SEGMENT_CODECS[segmentType].video as readonly string[]).includes(source) &&
    (maxBitrate === undefined || file.bitrate <= maxBitrate) &&
    // Beim Umpacken setzt ffmpeg das Kennzeichen neu (`hvc1`).
    codecViolations(
      profile.codecProfiles,
      'video',
      source,
      segmentType,
      context,
    ).filter((property) => property !== 'videocodectag').length === 0;

  let videoPlan: VideoDecision = { mode: 'copy' };
  if (!copyVideo) {
    // HEVC nur in fMP4: In MPEG-TS spielen es nicht alle Apps.
    const order =
      options.preferHevc && segmentType === 'mp4'
        ? (['hevc', 'h264', 'vp9'] as const)
        : (['h264', 'hevc', 'vp9'] as const);
    const target =
      order.find(
        (name) =>
          videoCodecs.includes(name) &&
          (name !== 'vp9' || segmentType === 'mp4'),
      ) ?? 'h264';
    const height = video
      ? heightCeiling(profile, target, video, maxBitrate ?? Infinity)
      : 0;
    videoPlan = {
      mode: 'encode',
      codec: target,
      bitrate: videoBitrate(height || 1080, budget),
      ...(video?.height && height < video.height && { maxHeight: height }),
      ...(burnIndex !== undefined && { burnSubtitleIndex: burnIndex }),
      ...((video?.dynamicRange ?? 'SDR') !== 'SDR' && { tonemap: true }),
    };
  }
  return {
    segmentType,
    video: videoPlan,
    audio: audioPlan,
    subtitlesInPlaylist: profile.subtitleProfiles.some(
      (entry) => entry.method === 'hls',
    ),
  };
}

export function selectAudio(
  file: MediaFile,
  index: number | undefined,
): MediaStreamInfo | undefined {
  const tracks = file.streams.filter((stream) => stream.type === 'audio');
  return (
    tracks.find((stream) => stream.index === index) ??
    tracks.find((stream) => stream.isDefault) ??
    tracks[0]
  );
}

/** Entscheidet wie der Jellyfin-Server, was die App mit der Datei anfangen kann. */
export function decideStream(
  file: MediaFile,
  profile: DeviceProfile | undefined,
  options: DecideOptions,
): StreamDecision {
  const video = file.streams.find((stream) => stream.type === 'video');
  const audio = selectAudio(file, options.audioIndex);
  const firstAudio = file.streams.find((stream) => stream.type === 'audio');
  const context: Context = {
    file,
    ...(video && { video }),
    ...(audio && { audio }),
    secondaryAudio: audio !== undefined && audio !== firstAudio,
  };
  const tracks = file.streams.filter((stream) => stream.type === 'subtitle');
  const selected = tracks.find(
    (stream) => stream.index === options.subtitleIndex,
  );
  const maxBitrate = options.maxBitrate ?? profile?.maxStreamingBitrate;

  const reasons: TranscodeReason[] = profile
    ? directPlayReasons(profile, context)
    : [];
  if (maxBitrate !== undefined && file.bitrate > maxBitrate) {
    reasons.push('ContainerBitrateExceedsLimit');
  }
  if (selected) {
    const { method } = subtitlePlan(profile, selected, true);
    if (method === 'Encode' || method === 'Hls') {
      reasons.push('SubtitleCodecNotSupported');
    }
  }
  if (options.enableDirectPlay === false) reasons.push('DirectPlayError');
  const directPlay = reasons.length === 0;

  const subtitles = new Map(
    tracks.map((stream) => [
      stream.index,
      subtitlePlan(profile, stream, directPlay),
    ]),
  );
  const transcodingProfile = profile?.transcodingProfiles.find(
    (entry) => entry.type === 'video' && entry.protocol === 'hls',
  );
  const burn =
    selected && subtitles.get(selected.index)?.method === 'Encode'
      ? selected.index
      : undefined;
  const hls =
    !directPlay &&
    profile &&
    transcodingProfile &&
    options.enableTranscoding !== false
      ? decideHls(
          profile,
          transcodingProfile,
          context,
          options,
          maxBitrate,
          burn,
        )
      : undefined;

  return {
    directPlay,
    directStream: directPlay && options.enableDirectStream !== false,
    transcoding: hls !== undefined,
    reasons: [...new Set(reasons)],
    ...(audio && { audioIndex: audio.index }),
    subtitleIndex: selected?.index ?? -1,
    ...(hls && { hls }),
    subtitles,
  };
}

export interface TrackPreferences {
  audioLanguage: string | null;
  subtitleLanguage: string | null;
  subtitleMode: string;
}
