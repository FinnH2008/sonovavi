import type { MediaStreamInfo, PlayCapabilities } from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { describe, expect, it } from 'vitest';
import { decidePlayback } from '../playback/decision.js';

const stream = (
  index: number,
  type: MediaStreamInfo['type'],
  codec: string,
  extra: Partial<MediaStreamInfo> = {},
): MediaStreamInfo => ({
  index,
  type,
  codec,
  isDefault: false,
  isForced: false,
  ...extra,
});

const h264 = stream(0, 'video', 'h264', {
  width: 1920,
  height: 1080,
  bitDepth: 8,
});
const aac = stream(1, 'audio', 'aac', { isDefault: true, channels: 2 });

const media = (container: string, streams: MediaStreamInfo[]): MediaFile => ({
  id: 'f',
  itemId: 'i',
  path: '/f',
  size: 1,
  mtimeMs: 1,
  position: 0,
  part: null,
  edition: null,
  quality: null,
  container,
  durationMs: 60_000,
  bitrate: 8_000_000,
  width: 1920,
  height: 1080,
  dynamicRange: 'SDR',
  streams,
  chapters: [],
  probedAt: 1,
  analyzedAt: 1,
  analysisError: null,
  missingSince: null,
  addedAt: 1,
});

const caps: PlayCapabilities = {
  h264: true,
  hevc: false,
  av1: false,
  vp9: true,
  hdr: false,
  aac: true,
  opus: true,
  ac3: false,
  eac3: false,
  flac: false,
  mkv: false,
};

function decide(
  file: MediaFile,
  request: Partial<Parameters<typeof decidePlayback>[2]> = {},
  canCopyVideo = true,
) {
  return decidePlayback(
    file,
    file.streams,
    { capabilities: caps, ...request },
    { canCopyVideo },
  );
}

describe('decidePlayback', () => {
  it('spielt passende MP4 direkt', () => {
    expect(decide(media('mp4', [h264, aac]))).toEqual({
      method: 'direct',
      reasons: [],
    });
  });

  it('verpackt MKV neu und behält den Ton', () => {
    const result = decide(media('mkv', [h264, aac]));
    expect(result.method).toBe('remux');
    expect(result.plan).toMatchObject({
      video: { mode: 'copy' },
      audio: { mode: 'copy' },
      segmentType: 'ts',
    });
    expect(result.reasons.join(' ')).toContain('MKV');
    expect(
      decide(media('mkv', [h264, aac]), {
        capabilities: { ...caps, mkv: true },
      }).method,
    ).toBe('direct');
  });

  it('wandelt um, solange die Schlüsselbilder fehlen', () => {
    const result = decide(media('mkv', [h264, aac]), {}, false);
    expect(result.method).toBe('transcode');
    expect(result.plan?.video.mode).toBe('encode');
    expect(result.reasons.join(' ')).toContain('vermessen');
  });

  it('wandelt HEVC um, wenn der Browser es nicht kann', () => {
    const hevc = stream(0, 'video', 'hevc', { width: 3840, height: 2160 });
    const result = decide(media('mp4', [hevc, aac]));
    expect(result.method).toBe('transcode');
    expect(result.reasons).toContain('Dein Browser kann HEVC nicht abspielen.');
    expect(result.plan?.video).toMatchObject({
      codec: 'h264',
      maxHeight: 2160,
    });
    const kept = decide(media('mkv', [hevc, aac]), {
      capabilities: { ...caps, hevc: true },
    });
    expect(kept).toMatchObject({
      method: 'remux',
      plan: { segmentType: 'mp4' },
    });
  });

  it('rechnet HDR ohne passenden Bildschirm herunter', () => {
    const hdr = stream(0, 'video', 'hevc', {
      colorTransfer: 'smpte2084',
      dynamicRange: 'HDR10',
      height: 1080,
      width: 1920,
    });
    const result = decide(media('mp4', [hdr, aac]), {
      capabilities: { ...caps, hevc: true },
    });
    expect(result.method).toBe('transcode');
    expect(result.plan?.video.tonemap).toBe(true);
  });

  it('wandelt 10-Bit-H.264 um', () => {
    const ten = stream(0, 'video', 'h264', { bitDepth: 10, height: 720 });
    expect(decide(media('mp4', [ten, aac])).method).toBe('transcode');
  });

  it('wandelt nur den Ton bei Dolby TrueHD', () => {
    const truehd = stream(1, 'audio', 'truehd', { channels: 8 });
    const result = decide(media('mkv', [h264, truehd]));
    expect(result.method).toBe('remux');
    expect(result.reasons).toContain('Tonspur Dolby TrueHD wird umgewandelt.');
    expect(result.plan?.audio).toMatchObject({ mode: 'encode', codec: 'aac' });
  });

  it('packt um, wenn eine andere als die erste Tonspur gewählt ist', () => {
    const second = stream(2, 'audio', 'aac', { channels: 2 });
    const file = media('mp4', [h264, aac, second]);
    expect(decide(file, { audioIndex: 1 }).method).toBe('direct');
    const result = decide(file, { audioIndex: 2 });
    expect(result).toMatchObject({ method: 'remux', plan: { audioIndex: 2 } });
  });

  it('rechnet Bild-Untertitel ins Video, Text nicht', () => {
    const text = stream(2, 'subtitle', 'subrip', { isTextSubtitle: true });
    const image = stream(3, 'subtitle', 'hdmv_pgs_subtitle', {
      isTextSubtitle: false,
    });
    const file = media('mp4', [h264, aac, text, image]);
    expect(decide(file, { subtitleIndex: 2 }).method).toBe('direct');
    expect(decide(file, { subtitleIndex: -1 }).method).toBe('direct');
    expect(decide(file, { subtitleIndex: 3 }).plan?.video).toMatchObject({
      mode: 'encode',
      burnSubtitleIndex: 3,
    });
  });

  it('hält Bitrate und Höhe ein', () => {
    const file = media('mp4', [h264, aac]);
    const small = decide(file, { maxHeight: 720, maxBitrate: 3_000_000 });
    expect(small.plan?.video).toMatchObject({
      mode: 'encode',
      maxHeight: 720,
      bitrate: 2_808_000,
    });
  });

  it('nimmt VP9 und Opus ohne H.264', () => {
    const result = decide(media('mkv', [h264, aac]), {
      capabilities: { ...caps, h264: false, aac: false },
    });
    expect(result.plan).toMatchObject({
      video: { codec: 'vp9' },
      audio: { codec: 'opus' },
      segmentType: 'mp4',
    });
  });
});

describe('decidePlayback mit Kontogrenzen und Optionen', () => {
  const mp4 = media('mp4', [h264, aac]);
  const run = (
    options: Partial<Parameters<typeof decidePlayback>[3]>,
    capabilities: Partial<PlayCapabilities> = {},
  ) =>
    decidePlayback(
      mp4,
      mp4.streams,
      { capabilities: { ...caps, ...capabilities } },
      { canCopyVideo: true, ...options },
    );

  it('ändert nichts, solange alles aus ist', () => {
    expect(
      run({ hevc: false, dialogBoost: false, normalizeVolume: false }),
    ).toMatchObject({ method: 'direct' });
  });

  it('hält die Übertragungsrate des Kontos ein', () => {
    const result = run({ bitrateLimit: 3_000_000 });
    expect(result.plan?.video).toMatchObject({
      mode: 'encode',
      maxHeight: 720,
      bitrate: 2_808_000,
    });
    // Eine größere eigene Wahl hebt die Grenze nicht auf.
    const asked = decidePlayback(
      mp4,
      mp4.streams,
      { capabilities: caps, maxBitrate: 20_000_000 },
      { canCopyVideo: true, bitrateLimit: 3_000_000 },
    );
    expect(asked.plan?.video.bitrate).toBe(2_808_000);
    expect(run({ bitrateLimit: 10_000_000 }).method).toBe('direct');
  });

  it('wandelt nur den Ton um, wenn Dialoge oder Lautstärke gewünscht sind', () => {
    const result = run({ dialogBoost: true, normalizeVolume: true });
    expect(result).toMatchObject({
      method: 'remux',
      plan: {
        video: { mode: 'copy' },
        audio: { mode: 'encode', dialog: true, normalize: true },
      },
    });
  });

  it('erzeugt HEVC nur mit Erlaubnis und passendem Client', () => {
    const limit = { bitrateLimit: 3_000_000 };
    expect(run({ ...limit, hevc: true }, { hevc: true }).plan).toMatchObject({
      video: { codec: 'hevc' },
      segmentType: 'mp4',
    });
    expect(run({ ...limit, hevc: true }).plan?.video.codec).toBe('h264');
    expect(run(limit, { hevc: true }).plan?.video.codec).toBe('h264');
  });
});
