import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MediaStreamInfo } from '@sonovavi/core';
import { describe, expect, it } from 'vitest';
import {
  audioCodecString,
  buildHlsArgs,
  codecString,
  detectEncoder,
  detectHevcEncoder,
  escapeFilterPath,
  outputSize,
  run,
  seekPreroll,
  SOFTWARE_ENCODER,
} from '../index.js';

const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };

const video = (extra: Partial<MediaStreamInfo>): MediaStreamInfo => ({
  index: 0,
  type: 'video',
  codec: 'h264',
  isDefault: true,
  isForced: false,
  ...extra,
});

describe('Codec-Angaben', () => {
  it('beschreibt Video- und Tonspuren', () => {
    expect(codecString(video({ profile: 'High', level: 40 }))).toBe(
      'avc1.640028',
    );
    expect(
      codecString(video({ profile: 'Constrained Baseline', level: 31 })),
    ).toBe('avc1.42E01F');
    expect(codecString(video({ codec: 'hevc', level: 93 }))).toBe(
      'hvc1.1.6.L93.B0',
    );
    expect(
      codecString(
        video({ codec: 'hevc', profile: 'Main 10', level: 153, bitDepth: 10 }),
      ),
    ).toBe('hvc1.2.4.L153.B0');
    expect(codecString(video({ codec: 'av1', level: 8, bitDepth: 10 }))).toBe(
      'av01.0.08M.10',
    );
    expect(codecString(video({ codec: 'vp9', height: 1080 }))).toBe(
      'vp09.00.40.08',
    );
    expect(
      ['aac', 'ac3', 'eac3', 'opus', 'flac'].map(audioCodecString),
    ).toEqual(['mp4a.40.2', 'ac-3', 'ec-3', 'opus', 'fLaC']);
  });

  it('rechnet nie hoch und liefert gerade Maße', () => {
    expect(outputSize(video({ width: 640, height: 360 }), 1080)).toEqual({
      width: 640,
      height: 360,
    });
    expect(outputSize(video({ width: 1920, height: 800 }), 480)).toEqual({
      width: 1152,
      height: 480,
    });
  });
});

describe('ffmpeg-Aufrufe', () => {
  it('nimmt ohne Grafikkarte libx264', async () => {
    expect(await detectEncoder(tools, 'off', '')).toBe(SOFTWARE_ENCODER);
    const missing = await detectEncoder(tools, 'vaapi', '/dev/gibt-es-nicht');
    expect(missing.name).toBe('libx264');
  });

  it('baut Klangoptionen und HEVC so, dass ffmpeg sie annimmt', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'klang-'));
    const input = path.join(dir, 'in.mkv');
    await run(tools.ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=160x120:r=25:d=2',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=sin(440*2*PI*t)|0|0|0|0|0:c=5.1:d=2',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      input,
    ]);
    const encoder = await detectHevcEncoder(tools, SOFTWARE_ENCODER);
    // Ohne libx265 fällt der Server auf H.264 zurück.
    if (!encoder) return;
    for (const channels of [1, 2, 6]) {
      const out = await fs.mkdtemp(path.join(dir, 'out-'));
      const args = buildHlsArgs({
        input,
        outDir: out,
        segmentType: 'mp4',
        startSegment: 0,
        starts: [0],
        video: {
          mode: 'encode',
          codec: 'hevc',
          stream: video({ width: 160, height: 120 }),
        },
        audio: {
          mode: 'encode',
          dialog: true,
          normalize: true,
          stream: { ...video({}), index: 1, type: 'audio', channels },
        },
        encoder,
        runId: 1,
      });
      await run(tools.ffmpeg, args);
      await expect(fs.stat(path.join(out, '0.m4s'))).resolves.toBeDefined();
    }
    await fs.rm(dir, { recursive: true, force: true });
  }, 60_000);

  it('gleicht den Sprungvorlauf nur bei B-Bildern aus', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preroll-'));
    const make = async (name: string, bframes: string) => {
      const file = path.join(dir, name);
      await run(tools.ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=160x90:d=1',
        '-c:v',
        'libx264',
        '-bf',
        bframes,
        file,
      ]);
      return file;
    };
    const withB = await make('b.mkv', '2');
    const without = await make('n.mkv', '0');
    expect(await seekPreroll(tools, withB, 'mkv')).toBeGreaterThan(0.13);
    expect(await seekPreroll(tools, without, 'mkv')).toBeLessThan(0.01);
    expect(await seekPreroll(tools, withB, 'mp4')).toBeLessThan(0.01);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('setzt Sprungmarke und Zeitversatz passend', () => {
    const args = buildHlsArgs({
      input: '/filme/a.mkv',
      outDir: '/tmp/x',
      segmentType: 'ts',
      startSegment: 2,
      starts: [0, 6, 12],
      video: { mode: 'encode', stream: video({ height: 720 }), codec: 'h264' },
      encoder: SOFTWARE_ENCODER,
      runId: 1,
    });
    expect(args[args.indexOf('-ss') + 1]).toBe('12.000000');
    expect(args[args.indexOf('-output_ts_offset') + 1]).toBe('13.000000');
  });

  it('maskiert Pfade so, dass libass sie findet', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'escape-'));
    const file = path.join(dir, "Ärger's [1], Teil; a:b \\ c.srt");
    await fs.writeFile(file, '1\n00:00:00,000 --> 00:00:01,000\nHi\n');
    await run(tools.ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=s=160x90:d=0.2',
      '-filter_complex',
      `[0:v]subtitles=filename=${escapeFilterPath(file)}[out]`,
      '-map',
      '[out]',
      '-f',
      'null',
      '-',
    ]);
    await fs.rm(dir, { recursive: true, force: true });
  });
});
