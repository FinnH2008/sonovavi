import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { displayAspect, parseProbe, probeFile, run } from '../index.js';

const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
let dir: string;

const ffmpeg = (...args: string[]) =>
  run(tools.ffmpeg, ['-v', 'error', '-y', ...args]);

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'probe-'));
  await fs.writeFile(
    path.join(dir, 'chapters.txt'),
    ';FFMETADATA1\ntitle=Testfilm\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=Anfang\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2000\nEND=4000\n',
  );
  await fs.writeFile(
    path.join(dir, 'sub.srt'),
    '1\n00:00:01,000 --> 00:00:02,000\nHallo\n',
  );
  await ffmpeg(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=25:d=4',
    '-f',
    'lavfi',
    '-i',
    'sine=r=48000:d=4',
    '-i',
    path.join(dir, 'sub.srt'),
    '-i',
    path.join(dir, 'chapters.txt'),
    '-map',
    '0',
    '-map',
    '1',
    '-map',
    '2',
    '-map_metadata',
    '3',
    '-map_chapters',
    '3',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    '-ac',
    '2',
    '-c:s',
    'srt',
    '-metadata:s:a:0',
    'language=ger',
    '-metadata:s:s:0',
    'title=Forced Untertitel',
    path.join(dir, 'movie.mkv'),
  );
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('probeFile', () => {
  it('liest Spuren, Sprache, Kapitel und Dauer', async () => {
    const probe = await probeFile(tools, path.join(dir, 'movie.mkv'));
    expect(probe.container).toBe('mkv');
    expect(probe.durationMs).toBeGreaterThan(3900);
    expect(probe.durationMs).toBeLessThan(4200);
    const [video, audio, subtitle] = probe.streams;
    expect(video).toMatchObject({
      type: 'video',
      codec: 'h264',
      width: 320,
      height: 180,
      fps: 25,
      bitDepth: 8,
      dynamicRange: 'SDR',
      interlaced: false,
    });
    expect(audio).toMatchObject({
      type: 'audio',
      language: 'ger',
      channels: 2,
    });
    expect(subtitle).toMatchObject({
      type: 'subtitle',
      isTextSubtitle: true,
      isForced: true,
    });
    expect(probe.chapters).toEqual([
      { startMs: 0, title: 'Anfang' },
      { startMs: 2000, title: 'Kapitel 2' },
    ]);
  });

  it('lehnt Dateien ohne Bild ab', async () => {
    const file = path.join(dir, 'ton.mp4');
    await ffmpeg('-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'aac', file);
    await expect(probeFile(tools, file)).rejects.toThrow('kein Bild');
  });
});

describe('parseProbe und displayAspect', () => {
  it('erkennt HDR und Dolby Vision und ignoriert Cover', () => {
    const probe = parseProbe('a.mkv', {
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1440,
          height: 1080,
          sample_aspect_ratio: '4:3',
          color_transfer: 'smpte2084',
          side_data_list: [
            {
              side_data_type: 'DOVI configuration record',
              dv_bl_signal_compatibility_id: 1,
            },
          ],
        },
        {
          index: 1,
          codec_type: 'video',
          codec_name: 'mjpeg',
          disposition: { attached_pic: 1 },
        },
      ],
    });
    const [video, ...rest] = probe.streams;
    expect(rest).toHaveLength(0);
    expect(video?.dynamicRange).toBe('DOVIWithHDR10');
    expect(video && displayAspect(video)).toBeCloseTo(16 / 9, 2);
  });
});
