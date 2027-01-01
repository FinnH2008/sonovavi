/** Testbilder mit selbst gebautem EXIF-Block. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { run } from '@sonovavi/media';

type Entry =
  | [tag: number, type: 2, value: string]
  | [tag: number, type: 3 | 4, value: number]
  | [tag: number, type: 5, value: number[]];

function ifd(entries: Entry[], start: number): Buffer {
  const head = Buffer.alloc(2 + entries.length * 12 + 4);
  head.writeUInt16LE(entries.length, 0);
  const tail: Buffer[] = [];
  let at = start + head.length;
  entries.forEach((entry, i) => {
    const [tag, type, value] = entry;
    const base = 2 + i * 12;
    let data: Buffer;
    let count = 1;
    if (type === 2) {
      data = Buffer.from(`${value}\0`);
      count = data.length;
    } else if (type === 5) {
      count = value.length;
      data = Buffer.alloc(count * 8);
      value.forEach((number, n) => {
        data.writeUInt32LE(Math.round(number * 1000), n * 8);
        data.writeUInt32LE(1000, n * 8 + 4);
      });
    } else {
      data = Buffer.alloc(type === 3 ? 2 : 4);
      if (type === 3) data.writeUInt16LE(value);
      else data.writeUInt32LE(value);
    }
    head.writeUInt16LE(tag, base);
    head.writeUInt16LE(type, base + 2);
    head.writeUInt32LE(count, base + 4);
    if (data.length <= 4) data.copy(head, base + 8);
    else {
      head.writeUInt32LE(at, base + 8);
      tail.push(data);
      at += data.length;
    }
  });
  return Buffer.concat([head, ...tail]);
}

export function exif(options: {
  orientation?: number;
  date?: string;
  make?: string;
  gps?: boolean;
}): Buffer {
  const { orientation = 1, date, make, gps } = options;
  const main = (exifAt: number, gpsAt: number): Entry[] => [
    ...(make ? ([[0x010f, 2, make]] as Entry[]) : []),
    [0x0112, 3, orientation],
    [0x8769, 4, exifAt],
    ...(gps ? ([[0x8825, 4, gpsAt]] as Entry[]) : []),
  ];
  const exifAt = 8 + ifd(main(0, 0), 8).length;
  const sub = ifd(date ? [[0x9003, 2, date]] : [], exifAt);
  const gpsAt = exifAt + sub.length;
  const position = ifd(
    [
      [1, 2, 'N'],
      [2, 5, [52, 31, 12]],
      [3, 2, 'W'],
      [4, 5, [13, 24, 0]],
    ],
    gpsAt,
  );
  return Buffer.concat([
    Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]),
    ifd(main(exifAt, gpsAt), 8),
    sub,
    position,
  ]);
}

/** Ein Bild aus ffmpeg; bei JPEG auf Wunsch mit EXIF. */
export async function makePhoto(
  target: string,
  options: { size?: string; exif?: Buffer } = {},
): Promise<string> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${options.size ?? '64x32'}:rate=1:duration=1`,
    '-frames:v',
    '1',
    target,
  ]);
  if (options.exif) {
    const data = await fs.readFile(target);
    const block = Buffer.concat([Buffer.from('Exif\0\0'), options.exif]);
    const head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(block.length + 2, 2);
    await fs.writeFile(
      target,
      Buffer.concat([data.subarray(0, 2), head, block, data.subarray(2)]),
    );
  }
  return target;
}
