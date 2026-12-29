import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { ConflictError, NotFoundError } from '@sonovavi/core';
import type { MediaFile } from '@sonovavi/db';
import { TIMESTAMP_BASE } from '@sonovavi/media';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HlsPlan, HlsSession } from '../context.js';
import {
  duration,
  ffmpeg,
  setup,
  startTimes,
  tools,
} from './playback-helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
const files: Record<string, MediaFile> = {};

/** 30 s, Schlüsselbilder an unregelmäßigen Stellen, B-Bilder, 23,976 fps. */
const source = (target: string, extra: string[] = []) =>
  ffmpeg(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=24000/1001:d=30',
    '-f',
    'lavfi',
    '-i',
    'sine=f=440:r=48000:d=30',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-bf',
    '3',
    '-g',
    '1000',
    '-sc_threshold',
    '0',
    '-force_key_frames',
    '0,2.1,7.3,8.5,15.9,22.2,27',
    '-c:a',
    'aac',
    '-ac',
    '2',
    ...extra,
    target,
  );

beforeAll(async () => {
  env = await setup({}, { MAX_TRANSCODES: '32' });
  for (const name of ['a.mkv', 'b.mp4']) {
    await source(path.join(env.dir, name));
    files[name] = (await env.add(name, path.join(env.dir, name))).file;
  }
});

afterAll(async () => {
  await env.close();
});

const file = (name: string): MediaFile => {
  const found = files[name];
  if (!found) throw new Error(`${name} fehlt`);
  return found;
};

const audioIndex = (media: MediaFile) =>
  media.streams.find((stream) => stream.type === 'audio')?.index;

function plan(
  media: MediaFile,
  mode: 'copy' | 'encode',
  extra: Partial<HlsPlan> = {},
): HlsPlan {
  const index = audioIndex(media);
  return {
    file: media,
    ...(index !== undefined && { audioIndex: index }),
    video: mode === 'copy' ? { mode } : { mode, codec: 'h264' },
    audio: { mode: 'encode', codec: 'aac', channels: 2 },
    segmentType: 'ts',
    ...extra,
  };
}

const segmentNames = (session: HlsSession) =>
  session
    .playlist()
    .split('\n')
    .filter((line) => /^\d+\./.test(line));

const lengths = (session: HlsSession) =>
  [...session.playlist().matchAll(/#EXTINF:([\d.]+),/g)].map((match) =>
    Number(match[1]),
  );

async function collect(session: HlsSession, order: readonly number[]) {
  const names = segmentNames(session);
  const result = new Map<
    number,
    { video?: number; audio?: number; path: string }
  >();
  for (const index of order) {
    const found = await session.segment(names[index] ?? '');
    if (found.endsWith('.m4s')) await session.segment('init.mp4');
    result.set(index, { ...(await startTimes(found)), path: found });
  }
  return result;
}

/** Die ganze Liste muss für ffmpeg ein Film der richtigen Länge sein. */
async function playsWhole(session: HlsSession, directory: string) {
  const list = path.join(directory, 'all.m3u8');
  await fs.writeFile(list, session.playlist());
  expect(Math.abs((await duration(list)) - 30)).toBeLessThan(0.4);
  await ffmpeg('-xerror', '-i', list, '-f', 'null', '-');
}

/**
 * Ein Lauf von vorn und eine Sitzung mit Sprüngen müssen je Segment dieselben
 * Zeitstempel liefern.
 */
async function compare(make: () => HlsPlan, name: string) {
  const full = await env.playback.openHls(`${name}-full`, make());
  const count = segmentNames(full).length;
  const all = Array.from({ length: count }, (_, i) => i);
  const reference = await collect(full, all);
  await playsWhole(full, path.dirname(reference.get(0)?.path ?? ''));

  const jumps = await env.playback.openHls(`${name}-jump`, make());
  const order = [count - 2, 1, count - 1, 2].filter((i) => i >= 0);
  const jumped = await collect(jumps, order);

  const starts = lengths(full).reduce<number[]>(
    (sum, length) => [...sum, (sum.at(-1) ?? 0) + length],
    [0],
  );
  for (const [index, entry] of reference) {
    const expected = (starts[index] ?? 0) + TIMESTAMP_BASE;
    expect(Math.abs((entry.video ?? 0) - expected)).toBeLessThan(0.08);
    expect(Math.abs((entry.audio ?? 0) - (entry.video ?? 0))).toBeLessThan(
      0.15,
    );
  }
  for (const [index, entry] of jumped) {
    const before = reference.get(index);
    expect(Math.abs((entry.video ?? 0) - (before?.video ?? 0))).toBeLessThan(
      0.08,
    );
    expect(Math.abs((entry.audio ?? 0) - (entry.video ?? 0))).toBeLessThan(
      0.15,
    );
  }
  await full.stop();
  await jumps.stop();
}

describe('Umwandeln im festen Raster', () => {
  it('liefert eine vollständige Liste mit 6-s-Segmenten', async () => {
    const session = await env.playback.openHls(
      'liste',
      plan(file('a.mkv'), 'encode'),
    );
    const list = session.playlist('seg/', 'token=x');
    expect(list).toContain('#EXT-X-VERSION:6');
    expect(list).toContain('#EXT-X-ENDLIST');
    expect(list).toContain('seg/0.ts?token=x');
    expect(lengths(session).slice(0, 4)).toEqual([6, 6, 6, 6]);
    expect(session.codecs()).toBe('avc1.64001E,mp4a.40.2');
    expect(session.bandwidth()).toBeGreaterThan(1_000_000);
    await session.stop();
  });

  it('beginnt Segment n bei n × 6 s, auch nach Sprüngen (TS)', async () => {
    await compare(() => plan(file('a.mkv'), 'encode'), 'encode-ts');
  });

  it('tut dasselbe in fMP4', async () => {
    await compare(
      () => plan(file('b.mp4'), 'encode', { segmentType: 'mp4' }),
      'encode-mp4',
    );
  });

  it('liefert VP9 und Opus für Browser ohne H.264', async () => {
    await compare(
      () =>
        plan(file('a.mkv'), 'encode', {
          video: { mode: 'encode', codec: 'vp9', bitrate: 500_000 },
          audio: { mode: 'encode', codec: 'opus', channels: 2 },
          segmentType: 'mp4',
        }),
      'vp9',
    );
  });
});

describe('Kopieren an den Schlüsselbildern', () => {
  it('nimmt die Grenzen aus der Datei', async () => {
    const session = await env.playback.openHls(
      'kopie-liste',
      plan(file('a.mkv'), 'copy'),
    );
    expect(lengths(session)).toHaveLength(7);
    expect(lengths(session)[0]).toBeCloseTo(2.148, 1);
    await session.stop();
  });

  for (const name of ['a.mkv', 'b.mp4']) {
    for (const segmentType of ['ts', 'mp4'] as const) {
      it(`bleibt nach Sprüngen gleich (${name}, ${segmentType})`, async () => {
        await compare(
          () => plan(file(name), 'copy', { segmentType }),
          `copy-${name}-${segmentType}`,
        );
      });
    }
  }

  it('kopiert auch den Ton', async () => {
    await compare(
      () => plan(file('a.mkv'), 'copy', { audio: { mode: 'copy' } }),
      'copy-audio',
    );
  });

  it('verpackt HEVC als hvc1 in fMP4', async () => {
    const target = path.join(env.dir, 'h.mkv');
    await ffmpeg(
      '-i',
      path.join(env.dir, 'a.mkv'),
      '-c:v',
      'libx265',
      '-preset',
      'ultrafast',
      '-x265-params',
      'log-level=error:keyint=100:min-keyint=100:scenecut=0:open-gop=0',
      '-c:a',
      'copy',
      target,
    );
    const media = (await env.add('h', target)).file;
    await compare(
      () => plan(media, 'copy', { segmentType: 'mp4' }),
      'copy-hevc',
    );
  });
});

/** Mittlere Helligkeit eines Streifens im Bild zur angegebenen Zeit. */
async function brightness(segment: string, seconds: number): Promise<number> {
  const { stdout } = await promisify(execFile)(
    tools.ffmpeg,
    [
      '-v',
      'error',
      '-copyts',
      '-i',
      segment,
      '-vf',
      `select=gte(t\\,${seconds + TIMESTAMP_BASE}),crop=iw:ih/3:0:ih*2/3,format=gray`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 1 << 24 },
  );
  return stdout.reduce((sum, value) => sum + value, 0) / stdout.length;
}

/** Ein Untertitelbild im PGS-Format: weißes Rechteck von `from` bis `to`. */
function pgs(from: number, to: number): Buffer {
  const segment = (pts: number, type: number, body: number[]) => {
    const head = Buffer.alloc(13);
    head.write('PG');
    head.writeUInt32BE(pts * 90_000, 2);
    head.writeUInt8(type, 10);
    head.writeUInt16BE(body.length, 11);
    return Buffer.concat([head, Buffer.from(body)]);
  };
  const u16 = (value: number) => [value >> 8, value & 255];
  const [width, height] = [200, 30];
  // Lauflängen: je Zeile „200 Punkte in Farbe 1“, dann Zeilenende.
  const line = [0, 0xc0, width, 1, 0, 0];
  const rle = Array.from({ length: height }, () => line).flat();
  const window = [0, ...u16(60), ...u16(140), ...u16(width), ...u16(height)];
  const pcs = (number: number, objects: number) => [
    ...u16(320),
    ...u16(180),
    0x10,
    ...u16(number),
    0x80,
    0,
    0,
    objects,
    ...(objects ? [0, 0, 0, 0, ...u16(60), ...u16(140)] : []),
  ];
  return Buffer.concat([
    // Ein leeres Bild bei 0, sonst schiebt ffmpeg die Zeiten an den Anfang.
    segment(0, 0x16, pcs(0, 0)),
    segment(0, 0x17, [1, ...window]),
    segment(0, 0x80, []),
    segment(from, 0x16, pcs(0, 1)),
    segment(from, 0x17, [1, ...window]),
    segment(from, 0x14, [0, 0, 1, 235, 128, 128, 255]),
    segment(from, 0x15, [
      0,
      0,
      0,
      0xc0,
      0,
      ...u16(rle.length + 4),
      ...u16(width),
      ...u16(height),
      ...rle,
    ]),
    segment(from, 0x80, []),
    segment(to, 0x16, pcs(1, 0)),
    segment(to, 0x17, [1, ...window]),
    segment(to, 0x80, []),
  ]);
}

describe('Untertitel im Bild', () => {
  const black = (target: string, extra: string[]) =>
    ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=320x180:r=25:d=20',
      ...extra,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      target,
    );
  const srt =
    '1\n00:00:13,000 --> 00:00:16,000\nWWWWWWWWWWWWWW\nWWWWWWWWWWWWWW\n';

  async function check(media: MediaFile, burnSubtitleIndex: number) {
    const session = await env.playback.openHls(
      `sub-${media.id}-${burnSubtitleIndex}`,
      plan(media, 'encode', {
        video: { mode: 'encode', codec: 'h264', burnSubtitleIndex },
        audio: { mode: 'none' },
      }),
    );
    // Sprung direkt ins dritte Segment (ab 12 s).
    const segment = await session.segment('2.ts');
    expect(await brightness(segment, 14)).toBeGreaterThan(
      (await brightness(segment, 17)) + 3,
    );
    await session.stop();
  }

  it('brennt eingebettete Textspuren an der richtigen Stelle ein', async () => {
    const subtitle = path.join(env.dir, 'in.srt');
    await fs.writeFile(subtitle, srt);
    const target = path.join(env.dir, "Ärger's [Teil 1], a; b.mkv");
    await black(target, ['-i', subtitle]);
    const media = (await env.add('text', target)).file;
    const index = media.streams.find((s) => s.type === 'subtitle')?.index;
    await check(media, index ?? -1);
  });

  it('brennt externe Dateien ein', async () => {
    const subtitle = path.join(env.dir, "ex's: [de], 1.srt");
    await fs.writeFile(subtitle, srt);
    const target = path.join(env.dir, 'ext.mkv');
    await black(target, []);
    const media = (await env.add('extern', target)).file;
    env.store.files.saveStreams(media.id, [
      ...media.streams,
      {
        index: 1,
        type: 'subtitle',
        codec: 'subrip',
        isDefault: false,
        isForced: false,
        isTextSubtitle: true,
        externalPath: subtitle,
      },
    ]);
    const updated = env.store.files.get(media.id);
    if (!updated) throw new Error('Datei fehlt');
    await check(updated, 1);
  });

  it('legt Bild-Untertitel darüber', async () => {
    const sup = path.join(env.dir, 'bild.sup');
    await fs.writeFile(sup, pgs(13, 16));
    const target = path.join(env.dir, 'pgs.mkv');
    await black(target, ['-i', sup, '-c:s', 'copy']);
    const media = (await env.add('pgs', target)).file;
    const stream = media.streams.find((s) => s.type === 'subtitle');
    expect(stream?.isTextSubtitle).toBe(false);
    await check(media, stream?.index ?? -1);
  });
});

describe('Farben und Ton', () => {
  it('rechnet HDR auf SDR um', async () => {
    const target = path.join(env.dir, 'hdr.mkv');
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=25:d=8',
      '-vf',
      'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      target,
    );
    const media = (await env.add('hdr', target)).file;
    const session = await env.playback.openHls(
      'hdr',
      plan(media, 'encode', {
        video: { mode: 'encode', codec: 'h264', tonemap: true },
        audio: { mode: 'none' },
      }),
    );
    const segment = await session.segment('1.ts');
    const { stdout } = await promisify(execFile)(tools.ffprobe, [
      '-v',
      'error',
      '-show_entries',
      'stream=pix_fmt,color_transfer',
      '-of',
      'csv=p=0',
      segment,
    ]);
    expect(stdout).toContain('yuv420p,bt709');
    await session.stop();
  });

  it('mischt 5.1 ab, ohne die Dialoge leiser zu machen', async () => {
    const target = path.join(env.dir, 'surround.mkv');
    // Nur der Mittenkanal trägt Ton.
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=160x90:r=25:d=8',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0|0|0.3*sin(2*PI*440*t)|0|0|0':c=5.1:s=48000:d=8",
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'ac3',
      target,
    );
    const media = (await env.add('surround', target)).file;
    const session = await env.playback.openHls(
      'surround',
      plan(media, 'encode'),
    );
    const segment = await session.segment('0.ts');
    const level = async (input: string, filter: string) => {
      const { stderr } = await promisify(execFile)(tools.ffmpeg, [
        '-i',
        input,
        '-vn',
        '-af',
        `${filter}volumedetect`,
        '-f',
        'null',
        '-',
      ]);
      return Number(/mean_volume: (-?[\d.]+)/.exec(stderr)?.[1]);
    };
    const original = await level(target, 'pan=mono|c0=c2,');
    const mixed = await level(segment, 'pan=mono|c0=c0,');
    expect(mixed).toBeGreaterThan(original - 2.5);
    expect(mixed).toBeLessThan(original + 1);
    await session.stop();
  });
});

describe('Sitzungen', () => {
  const processes = async (needle: string) => {
    try {
      const { stdout } = await promisify(execFile)('pgrep', ['-f', needle]);
      return stdout.trim().split('\n');
    } catch {
      return [];
    }
  };

  it('prüft Namen streng', async () => {
    const session = await env.playback.openHls(
      'namen',
      plan(file('a.mkv'), 'encode'),
    );
    for (const name of [
      '../0.ts',
      '0.m4s',
      '99.ts',
      'init.mp4',
      'x',
      '0.ts/',
    ]) {
      await expect(session.segment(name)).rejects.toThrow(NotFoundError);
    }
    await session.stop();
    expect(env.playback.getHls(session.id)).toBeUndefined();
  });

  it('teilt gleiche Aufträge und ersetzt geänderte', async () => {
    const first = await env.playback.openHls(
      'k',
      plan(file('a.mkv'), 'encode'),
    );
    const again = await env.playback.openHls(
      'k',
      plan(file('a.mkv'), 'encode'),
    );
    expect(again.id).toBe(first.id);
    const other = await env.playback.openHls('k', plan(file('a.mkv'), 'copy'));
    expect(other.id).not.toBe(first.id);
    expect(env.playback.getHls(first.id)).toBeUndefined();
    await env.playback.closeHls(other.id);
    await expect(fs.readdir(env.transcodes)).resolves.not.toContain(other.id);
  });

  it('hält die Obergrenze ein', async () => {
    const small = await setup({}, { MAX_TRANSCODES: '1' });
    const media = (await small.add('a', path.join(env.dir, 'a.mkv'))).file;
    await small.playback.openHls('1', plan(media, 'encode'));
    await expect(
      small.playback.openHls('2', plan(media, 'encode')),
    ).rejects.toThrow(ConflictError);
    await small.close();
  });

  it('räumt beim Start Reste eines früheren Laufs weg', async () => {
    const stale = path.join(env.dir, 'alt', 'f'.repeat(32));
    const foreign = path.join(env.dir, 'alt', 'fremd');
    await fs.mkdir(stale, { recursive: true });
    await fs.mkdir(foreign);
    const next = await setup({}, {}, path.join(env.dir, 'alt'));
    await expect(fs.readdir(path.join(env.dir, 'alt'))).resolves.toEqual([
      'fremd',
    ]);
    await next.close();
  });

  it('beendet ffmpeg bei Leerlauf und startet bei Bedarf neu', async () => {
    const quick = await setup({ timing: { idleMs: 300, tickMs: 50 } });
    const long = path.join(quick.dir, 'lang.mkv');
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=25:d=400',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      long,
    );
    const media = (await quick.add('lang', long)).file;
    const session = await quick.playback.openHls(
      'l',
      plan(media, 'encode', { audio: { mode: 'none' } }),
    );
    await session.segment('0.ts');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await processes(session.id)).toEqual([]);
    await session.segment('40.ts');
    await quick.close();
  });

  it('bremst ffmpeg bei großem Vorsprung und weckt es wieder', async () => {
    const slow = await setup({
      timing: { tickMs: 50, pauseAheadSeconds: 20, resumeAheadSeconds: 10 },
    });
    const long = path.join(slow.dir, 'lang.mkv');
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=25:d=400',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      long,
    );
    const media = (await slow.add('lang', long)).file;
    const session = await slow.playback.openHls(
      'l',
      plan(media, 'encode', { audio: { mode: 'none' } }),
    );
    await session.segment('0.ts');
    const [pid] = await processes(session.id);
    const state = async () =>
      (await fs.readFile(`/proc/${pid}/stat`, 'utf8')).split(' ')[2];
    await expect.poll(state, { timeout: 10_000 }).toBe('T');
    const directory = path.join(slow.transcodes, session.id);
    const count = (await fs.readdir(directory)).filter((name) =>
      name.endsWith('.ts'),
    ).length;
    await session.segment(`${count + 1}.ts`);
    await slow.close();
  });

  it('löscht Segmente weit hinter der Spielposition', async () => {
    const tidy = await setup({
      timing: { tickMs: 50, keepBehindSeconds: 6 },
    });
    const media = (await tidy.add('a', path.join(env.dir, 'a.mkv'))).file;
    const session = await tidy.playback.openHls('t', plan(media, 'encode'));
    const first = await session.segment('0.ts');
    await session.segment('4.ts');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(fs.stat(first)).rejects.toThrow();
    // Wer zurückspringt, bekommt das Segment neu erzeugt.
    await expect(session.segment('0.ts')).resolves.toBe(first);
    await tidy.close();
  });
});
