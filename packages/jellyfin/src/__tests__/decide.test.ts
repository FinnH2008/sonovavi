/**
 * Die Profile sind aus den Quelltexten der Apps nachgebaut: Swiftfin mit
 * AVPlayer und MPV, dazu der Web-Client, wie er sich in Chrome meldet.
 */
import type { MediaStreamInfo } from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { describe, expect, it } from 'vitest';
import { decideStream, type DecideOptions } from '../decide.js';
import { parseDeviceProfile, type DeviceProfile } from '../profile.js';

const rule = (
  Condition: string,
  Property: string,
  Value: string,
  IsRequired = false,
) => ({ Condition, Property, Value, IsRequired });

const play = (Container: string, VideoCodec: string, AudioCodec: string) => ({
  Type: 'Video',
  Container,
  VideoCodec,
  AudioCodec,
});

const hls = (VideoCodec: string, AudioCodec: string, channels: string) => ({
  Type: 'Video',
  Protocol: 'hls',
  Context: 'Streaming',
  Container: 'mp4',
  VideoCodec,
  AudioCodec,
  MaxAudioChannels: channels,
});

const subtitles = (Method: string, formats: string) =>
  formats.split(',').map((Format) => ({ Format, Method }));

const H264_PROFILES = 'high|main|baseline|constrained baseline';

function profile(raw: object): DeviceProfile {
  const parsed = parseDeviceProfile(raw);
  if (!parsed) throw new Error('Profil nicht gelesen');
  return parsed;
}

const avPlayer = profile({
  MaxStreamingBitrate: 120_000_000,
  DirectPlayProfiles: [
    play('mp4,m4v', 'h264,mpeg4,hevc', 'aac,ac3,alac,eac3,flac'),
    play('mov', 'h264,mjpeg,mpeg4,hevc', 'aac,ac3,alac,eac3,mp3,pcm_s16le'),
  ],
  TranscodingProfiles: [hls('hevc,h264,mpeg4', 'aac,ac3,alac,eac3,flac', '8')],
  SubtitleProfiles: [
    ...subtitles('Embed', 'cc_dec,ttml'),
    ...subtitles('Encode', 'dvbsub,dvdsub,pgssub,xsub'),
    ...subtitles('Hls', 'vtt'),
  ],
  CodecProfiles: [
    {
      Type: 'Video',
      Codec: 'h264',
      Conditions: [
        rule('NotEquals', 'IsAnamorphic', 'true'),
        rule('EqualsAny', 'VideoProfile', H264_PROFILES),
        rule('LessThanEqual', 'VideoLevel', '80'),
        rule('EqualsAny', 'VideoRangeType', 'SDR|DOVIWithSDR'),
        rule('NotEquals', 'IsInterlaced', 'true'),
      ],
    },
    {
      Type: 'Video',
      Codec: 'hevc',
      Conditions: [
        rule('EqualsAny', 'VideoProfile', 'main|main 10'),
        rule('LessThanEqual', 'VideoLevel', '175'),
        rule('EqualsAny', 'VideoRangeType', 'SDR|HDR10|HLG|DOVIWithHDR10'),
        rule('EqualsAny', 'VideoCodecTag', 'hvc1|dvh1', true),
        rule('LessThanEqual', 'VideoFramerate', '60', true),
      ],
    },
  ],
});

const mpv = profile({
  MaxStreamingBitrate: 120_000_000,
  DirectPlayProfiles: [
    play(
      'avi,flv,m4v,mkv,mov,mp4,mpegts,ts,3g2,3gp,webm',
      'h264,hevc,mpeg2video,mpeg4,vc1,vp8,vp9',
      'aac,ac3,dts,eac3,flac,mp2,mp3,opus,truehd,vorbis',
    ),
  ],
  TranscodingProfiles: [
    hls('h264,hevc,vp9', 'aac,ac3,alac,dts,eac3,flac,mp3,opus,truehd', '8'),
  ],
  SubtitleProfiles: [
    ...subtitles('Embed', 'ass,dvdsub,mov_text,pgssub,ssa,subrip,vtt'),
    ...subtitles('External', 'subrip,ass,ssa,vtt'),
    ...subtitles('Encode', 'dvbsub,dvdsub,pgssub,vtt,xsub'),
  ],
  CodecProfiles: [
    {
      Type: 'Video',
      Codec: 'hevc',
      Conditions: [
        rule('EqualsAny', 'VideoProfile', 'main|main 10'),
        rule('EqualsAny', 'VideoRangeType', 'SDR|HLG|HDR10|HDR10Plus', true),
      ],
    },
  ],
});

const web = profile({
  MaxStreamingBitrate: 120_000_000,
  DirectPlayProfiles: [
    play('webm', 'vp8,vp9,av1', 'vorbis,opus'),
    play('mp4,m4v', 'h264,vp9,av1', 'aac,mp3,opus,flac'),
    play('hls', 'h264', 'aac'),
  ],
  TranscodingProfiles: [
    { Type: 'Audio', Protocol: 'http', Container: 'mp3', AudioCodec: 'mp3' },
    hls('h264,vp9', 'aac,opus,flac', '2'),
  ],
  SubtitleProfiles: subtitles('External', 'vtt,ass,ssa'),
  ContainerProfiles: [],
  CodecProfiles: [
    {
      Type: 'VideoAudio',
      Conditions: [rule('LessThanEqual', 'AudioChannels', '2')],
    },
    {
      Type: 'Video',
      Codec: 'h264',
      Conditions: [
        rule('NotEquals', 'IsAnamorphic', 'true'),
        rule('EqualsAny', 'VideoProfile', H264_PROFILES),
        rule('EqualsAny', 'VideoRangeType', 'SDR'),
        rule('LessThanEqual', 'VideoLevel', '52'),
      ],
    },
  ],
});

const videoStream = (more: Partial<MediaStreamInfo> = {}): MediaStreamInfo => ({
  index: 0,
  type: 'video',
  codec: 'h264',
  profile: 'High',
  level: 41,
  width: 1920,
  height: 1080,
  fps: 24,
  isDefault: true,
  isForced: false,
  isHearingImpaired: false,
  ...more,
});
const audioStream = (more: Partial<MediaStreamInfo> = {}): MediaStreamInfo => ({
  index: 1,
  type: 'audio',
  codec: 'aac',
  channels: 2,
  isDefault: true,
  isForced: false,
  isHearingImpaired: false,
  ...more,
});
const subtitle = (more: Partial<MediaStreamInfo>): MediaStreamInfo => ({
  index: 2,
  type: 'subtitle',
  codec: 'subrip',
  isDefault: false,
  isForced: false,
  isHearingImpaired: false,
  isTextSubtitle: true,
  ...more,
});

function file(container: string, streams: MediaStreamInfo[]): MediaFile {
  return {
    id: 'f'.repeat(32),
    itemId: 'a'.repeat(32),
    path: `/filme/film.${container}`,
    size: 4_000_000_000,
    mtimeMs: 1,
    position: 0,
    part: null,
    edition: null,
    quality: null,
    container,
    durationMs: 5_400_000,
    bitrate: 8_000_000,
    width: 1920,
    height: 1080,
    dynamicRange: 'SDR',
    streams,
    chapters: [],
    addedAt: 1,
    analyzedAt: null,
    missingSince: null,
  } as unknown as MediaFile;
}

const decide = (
  target: MediaFile,
  device: DeviceProfile,
  options: Partial<DecideOptions> = {},
) => decideStream(target, device, { canCopyVideo: true, ...options });

const mp4 = file('mp4', [videoStream(), audioStream()]);
const mkv = file('mkv', [videoStream(), audioStream()]);

describe('Swiftfin mit AVPlayer', () => {
  it('spielt H.264 in MP4 direkt', () => {
    const result = decide(mp4, avPlayer);
    expect(result.directPlay).toBe(true);
    expect(result.hls).toBeUndefined();
  });

  it('packt MKV nur um', () => {
    const result = decide(mkv, avPlayer);
    expect(result.reasons).toEqual(['ContainerNotSupported']);
    expect(result.hls).toMatchObject({
      segmentType: 'mp4',
      video: { mode: 'copy' },
      audio: { mode: 'copy' },
    });
  });

  it('verlangt bei HEVC das Kennzeichen hvc1', () => {
    const hevc = (codecTag: string) =>
      file('mp4', [
        videoStream({
          codec: 'hevc',
          profile: 'Main 10',
          level: 150,
          dynamicRange: 'HDR10',
          codecTag,
        }),
        audioStream(),
      ]);
    expect(decide(hevc('hvc1'), avPlayer).directPlay).toBe(true);
    const other = decide(hevc('hev1'), avPlayer);
    expect(other.reasons).toEqual(['VideoCodecTagNotSupported']);
    expect(other.hls?.video.mode).toBe('copy');
  });

  it('wandelt DTS um und lässt das Bild unberührt', () => {
    const dts = file('mkv', [
      videoStream(),
      audioStream({ codec: 'dts', channels: 6 }),
    ]);
    expect(decide(dts, avPlayer).hls).toMatchObject({
      video: { mode: 'copy' },
      audio: { mode: 'encode', codec: 'aac', channels: 6 },
    });
  });

  it('brennt Bild-Untertitel ein und bietet Text in der Liste an', () => {
    const pgs = file('mp4', [
      videoStream(),
      audioStream(),
      subtitle({ codec: 'hdmv_pgs_subtitle', isTextSubtitle: false }),
    ]);
    expect(
      decide(pgs, avPlayer, { subtitleIndex: 2 }).hls?.video,
    ).toMatchObject({ mode: 'encode', burnSubtitleIndex: 2 });
    const text = file('mp4', [videoStream(), audioStream(), subtitle({})]);
    const result = decide(text, avPlayer, { subtitleIndex: 2 });
    expect(result.subtitles.get(2)).toEqual({ method: 'Hls' });
    expect(result.hls).toMatchObject({
      video: { mode: 'copy' },
      subtitlesInPlaylist: true,
    });
  });
});

describe('Swiftfin mit MPV', () => {
  it('spielt MKV mit eingebetteten PGS direkt', () => {
    const pgs = file('mkv', [
      videoStream(),
      audioStream({ codec: 'dts' }),
      subtitle({ codec: 'hdmv_pgs_subtitle', isTextSubtitle: false }),
    ]);
    const result = decide(pgs, mpv, { subtitleIndex: 2 });
    expect(result.directPlay).toBe(true);
    expect(result.subtitles.get(2)).toEqual({ method: 'Embed' });
  });

  it('lädt eine Untertiteldatei daneben nach', () => {
    const external = file('mkv', [
      videoStream(),
      audioStream(),
      subtitle({ externalPath: '/filme/film.de.srt' }),
    ]);
    const result = decide(external, mpv, { subtitleIndex: 2 });
    expect(result.directPlay).toBe(true);
    expect(result.subtitles.get(2)).toEqual({
      method: 'External',
      format: 'srt',
    });
  });

  it('wandelt Dolby Vision ohne Basisschicht um und rechnet auf SDR', () => {
    const vision = file('mkv', [
      videoStream({ codec: 'hevc', profile: 'Main 10', dynamicRange: 'DOVI' }),
      audioStream(),
    ]);
    const result = decide(vision, mpv);
    expect(result.reasons).toEqual(['VideoRangeTypeNotSupported']);
    expect(result.hls?.video).toMatchObject({ mode: 'encode', tonemap: true });
  });
});

describe('Web-Client', () => {
  it('spielt MP4 direkt und MKV über HLS', () => {
    expect(decide(mp4, web).directPlay).toBe(true);
    expect(decide(mkv, web).hls?.video.mode).toBe('copy');
  });

  it('mischt Mehrkanalton auf Stereo', () => {
    const surround = file('mp4', [videoStream(), audioStream({ channels: 6 })]);
    const result = decide(surround, web);
    expect(result.reasons).toEqual(['AudioChannelsNotSupported']);
    expect(result.hls?.audio).toMatchObject({ mode: 'encode', channels: 2 });
  });

  it('hält eine gewählte Bitrate ein', () => {
    const result = decide(mp4, web, { maxBitrate: 3_000_000 });
    expect(result.reasons).toEqual(['ContainerBitrateExceedsLimit']);
    expect(result.hls?.video).toMatchObject({
      mode: 'encode',
      codec: 'h264',
      maxHeight: 720,
    });
  });

  it('liefert Textuntertitel als eigene Datei', () => {
    const text = file('mp4', [videoStream(), audioStream(), subtitle({})]);
    expect(decide(text, web, { subtitleIndex: 2 }).subtitles.get(2)).toEqual({
      method: 'External',
      format: 'vtt',
    });
  });

  it('wandelt nicht um, wenn die App das abstellt', () => {
    const result = decide(mkv, web, { enableTranscoding: false });
    expect(result.directPlay).toBe(false);
    expect(result.hls).toBeUndefined();
  });
});

describe('HEVC als Ausgabe', () => {
  const device: DeviceProfile = {
    ...avPlayer,
    directPlayProfiles: [],
    transcodingProfiles: [
      {
        type: 'video',
        protocol: 'hls',
        context: 'streaming',
        container: 'mp4',
        videoCodec: 'h264,hevc',
        audioCodec: 'aac',
      },
    ],
  };

  it('bleibt ohne Einstellung bei H.264', () => {
    const result = decide(mp4, device, { allowVideoStreamCopy: false });
    expect(result.hls?.video.codec).toBe('h264');
  });

  it('nimmt mit Einstellung HEVC, wenn neu gerechnet wird', () => {
    const result = decide(mp4, device, {
      preferHevc: true,
      allowVideoStreamCopy: false,
    });
    expect(result.hls?.video.codec).toBe('hevc');
  });
});
