import type {
  MediaStreamInfo,
  PlayCapabilities,
  PlayRequest,
} from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { defaultVideoBitrate, isHdr, outputSize } from '@sonovavi/media';
import type { AudioPlan, HlsPlan, VideoPlan } from '../context.js';

export interface PlaybackDecision {
  method: 'direct' | 'remux' | 'transcode';
  /** Klartext für die Anzeige, leer bei direkter Wiedergabe. */
  reasons: string[];
  plan?: HlsPlan;
}

export interface DecisionOptions {
  /** Schlüsselbilder sind bekannt, das Bild lässt sich also umpacken. */
  canCopyVideo: boolean;
  /** HEVC darf als Ausgabe entstehen (Einstellung und Encoder). */
  hevc?: boolean;
  /** Höchste Übertragungsrate des Kontos. */
  bitrateLimit?: number | undefined;
  dialogBoost?: boolean;
  normalizeVolume?: boolean;
}

const DIRECT_CONTAINERS = new Set(['mp4', 'm4v', 'mov', 'webm']);
const AUDIO_BITRATE = 192_000;

const VIDEO_NAMES: Record<string, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  mpeg2video: 'MPEG-2',
  mpeg4: 'MPEG-4',
  vc1: 'VC-1',
};

const AUDIO_NAMES: Record<string, string> = {
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  eac3: 'Dolby Digital Plus',
  ac3: 'Dolby Digital',
  flac: 'FLAC',
  opus: 'Opus',
  aac: 'AAC',
  mp2: 'MPEG-Audio',
  pcm_s16le: 'unkomprimierter Ton',
  pcm_s24le: 'unkomprimierter Ton',
};

const videoName = (codec: string) => VIDEO_NAMES[codec] ?? codec.toUpperCase();
const audioName = (codec: string) => AUDIO_NAMES[codec] ?? codec.toUpperCase();

function playsVideo(
  video: MediaStreamInfo,
  capabilities: PlayCapabilities,
): boolean {
  switch (video.codec) {
    case 'h264':
      return capabilities.h264 && (video.bitDepth ?? 8) <= 8;
    case 'hevc':
      return capabilities.hevc;
    case 'av1':
      return capabilities.av1;
    case 'vp9':
      return capabilities.vp9;
    default:
      return false;
  }
}

function playsAudio(codec: string, capabilities: PlayCapabilities): boolean {
  switch (codec) {
    case 'aac':
      return capabilities.aac;
    case 'mp3':
      return true;
    case 'opus':
      return capabilities.opus;
    case 'ac3':
      return capabilities.ac3;
    case 'eac3':
      return capabilities.eac3;
    case 'flac':
      return capabilities.flac;
    default:
      return false;
  }
}

/** Mehr Zeilen lohnen sich bei so wenig Daten nicht. */
const heightFor = (bitrate: number): number | undefined =>
  bitrate <= 1_500_000
    ? 480
    : bitrate <= 4_000_000
      ? 720
      : bitrate <= 12_000_000
        ? 1080
        : undefined;

const smallest = (...values: (number | undefined)[]) => {
  const known = values.filter((value): value is number => Boolean(value));
  return known.length ? Math.min(...known) : undefined;
};

/** Entscheidet, wie die Web-App eine Datei bekommt. */
export function decidePlayback(
  file: MediaFile,
  streams: readonly MediaStreamInfo[],
  request: PlayRequest,
  options: DecisionOptions,
): PlaybackDecision {
  const caps = request.capabilities;
  const video = streams.find((stream) => stream.type === 'video');
  if (!video) return { method: 'direct', reasons: [] };

  const audioStreams = streams.filter((stream) => stream.type === 'audio');
  const fallback =
    audioStreams.find((stream) => stream.isDefault) ?? audioStreams[0];
  const audio =
    audioStreams.find((stream) => stream.index === request.audioIndex) ??
    fallback;
  const subtitle = streams.find(
    (stream) =>
      stream.type === 'subtitle' && stream.index === request.subtitleIndex,
  );
  // Text zeichnet die Web-App selbst, nur Bilder müssen ins Video.
  const burn = subtitle && !subtitle.isTextSubtitle ? subtitle : undefined;

  const videoReasons: string[] = [];
  if (!playsVideo(video, caps)) {
    videoReasons.push(
      video.codec === 'h264' && (video.bitDepth ?? 8) > 8
        ? 'Dein Browser kann H.264 mit 10 Bit nicht abspielen.'
        : `Dein Browser kann ${videoName(video.codec)} nicht abspielen.`,
    );
  }
  const hdr = isHdr(video) || video.dynamicRange === 'DOVI';
  if (hdr && !caps.hdr) {
    videoReasons.push(
      'Dein Bildschirm zeigt kein HDR; die Farben werden angepasst.',
    );
  }
  const { bitrateLimit } = options;
  const maxBitrate = smallest(request.maxBitrate, bitrateLimit);
  // Ohne bekannte Rate lässt sich die Grenze des Kontos nicht zusichern.
  const overLimit = Boolean(
    bitrateLimit && (!file.bitrate || file.bitrate > bitrateLimit),
  );
  const maxHeight = smallest(
    request.maxHeight,
    caps.maxHeight,
    overLimit ? heightFor(bitrateLimit as number) : undefined,
  );
  const height = video.height ?? file.height ?? 0;
  if (maxHeight && height > maxHeight) {
    videoReasons.push(`Das Bild wird auf ${maxHeight} Zeilen verkleinert.`);
  }
  if (request.maxBitrate && file.bitrate > request.maxBitrate) {
    videoReasons.push(
      'Die Datei ist größer als die gewählte Übertragungsrate.',
    );
  } else if (overLimit) {
    videoReasons.push(
      'Dein Konto begrenzt die Übertragungsrate; die Datei wird verkleinert.',
    );
  }
  if (video.interlaced) {
    videoReasons.push(
      'Das Bild liegt im Halbbildverfahren vor und wird geglättet.',
    );
  }
  if (burn) {
    videoReasons.push(
      'Die Untertitel sind Bilder und werden ins Video gerechnet.',
    );
  }

  const audioSupported = !audio || playsAudio(audio.codec, caps);
  const otherTrack = Boolean(audio && audio.index !== audioStreams[0]?.index);
  const audioReasons: string[] = [];
  if (audio && !audioSupported) {
    audioReasons.push(`Tonspur ${audioName(audio.codec)} wird umgewandelt.`);
  }

  const effects = Boolean(
    audio && (options.dialogBoost || options.normalizeVolume),
  );
  if (audio && options.dialogBoost) {
    audioReasons.push('Dialoge werden angehoben.');
  }
  if (audio && options.normalizeVolume) {
    audioReasons.push('Die Lautstärke wird angeglichen.');
  }

  const container = file.container;
  const containerFits =
    DIRECT_CONTAINERS.has(container) || (container === 'mkv' && caps.mkv);

  if (
    videoReasons.length === 0 &&
    audioSupported &&
    !effects &&
    !otherTrack &&
    containerFits
  ) {
    return { method: 'direct', reasons: [] };
  }

  const reasons = [...videoReasons, ...audioReasons];
  if (otherTrack) {
    reasons.push('Die gewählte Tonspur kann der Browser nicht selbst wählen.');
  }
  if (!containerFits) {
    reasons.push(
      `Das Dateiformat ${container.toUpperCase()} wird neu verpackt.`,
    );
  }

  const remux = videoReasons.length === 0 && options.canCopyVideo;
  if (videoReasons.length === 0 && !options.canCopyVideo) {
    reasons.push(
      'Die Datei ist noch nicht vermessen und wird deshalb umgewandelt.',
    );
  }

  let videoPlan: VideoPlan;
  if (remux) {
    videoPlan = { mode: 'copy' };
  } else {
    const codec =
      !caps.h264 && caps.vp9
        ? 'vp9'
        : options.hevc && caps.hevc
          ? 'hevc'
          : 'h264';
    const target = outputSize(video, maxHeight);
    // HEVC braucht für dasselbe Bild etwa ein Drittel weniger.
    const standard = Math.round(
      defaultVideoBitrate(target.height) * (codec === 'hevc' ? 0.65 : 1),
    );
    const audioShare = audio ? AUDIO_BITRATE : 0;
    const bitrate = maxBitrate
      ? Math.max(300_000, Math.min(standard, maxBitrate - audioShare))
      : standard;
    videoPlan = {
      mode: 'encode',
      codec,
      bitrate,
      maxHeight: target.height,
      ...(isHdr(video) && { tonemap: true }),
      ...(burn && { burnSubtitleIndex: burn.index }),
    };
  }

  const audioCodec = caps.aac ? 'aac' : 'opus';
  let audioPlan: AudioPlan = { mode: 'none' };
  if (audio) {
    // Beim Umrechnen wird auch der Ton neu erzeugt: eine Fehlerquelle weniger.
    audioPlan =
      audioSupported && remux && !effects
        ? { mode: 'copy' }
        : {
            mode: 'encode',
            codec: audioCodec,
            channels: 2,
            bitrate: AUDIO_BITRATE,
            ...(options.dialogBoost && { dialog: true }),
            ...(options.normalizeVolume && { normalize: true }),
          };
  }

  const needsMp4 =
    (videoPlan.mode === 'copy' && video.codec !== 'h264') ||
    videoPlan.codec === 'vp9' ||
    videoPlan.codec === 'hevc' ||
    (audioPlan.mode === 'encode' && audioPlan.codec === 'opus') ||
    (audioPlan.mode === 'copy' &&
      (audio?.codec === 'opus' || audio?.codec === 'flac'));

  return {
    method: remux ? 'remux' : 'transcode',
    reasons,
    plan: {
      file,
      ...(audio && { audioIndex: audio.index }),
      video: videoPlan,
      audio: audioPlan,
      segmentType: needsMp4 ? 'mp4' : 'ts',
    },
  };
}
