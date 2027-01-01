/**
 * Fotos: Kopfdaten und EXIF selbst gelesen (begrenzt, ohne weitere
 * Abhängigkeit), Vorschauen mit ffmpeg.
 */
import fs from 'node:fs/promises';
import { MediaError } from '@sonovavi/core';
import { run, type Tools } from './process.js';

export type PhotoFormat = 'jpeg' | 'png' | 'webp' | 'gif';

export interface PhotoInfo {
  format: PhotoFormat;
  /** Maße der gespeicherten Pixel, also vor der Drehung. */
  width: number;
  height: number;
  /** EXIF 1 bis 8. */
  orientation: number;
  /** Aufnahmezeit als Uhrzeit der Kamera, gerechnet wie UTC. */
  takenAt?: number;
  camera?: string;
  latitude?: number;
  longitude?: number;
}

/** Größere Bilder werden nicht entpackt: Schutz vor „Bildbomben“. */
export const MAX_PHOTO_PIXELS = 120_000_000;
const MAX_EXIF = 256 * 1024;
const MAX_BLOCKS = 500;
const MAX_ENTRIES = 512;

type Read = (offset: number, length: number) => Promise<Buffer>;
type Exif = Pick<
  PhotoInfo,
  'orientation' | 'takenAt' | 'camera' | 'latitude' | 'longitude'
>;

function parseDate(text: string): number | undefined {
  const parts = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text);
  if (!parts) return undefined;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = parts
    .slice(1)
    .map(Number);
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  const valid =
    year >= 1826 &&
    year <= 2200 &&
    new Date(time).getUTCMonth() === month - 1 &&
    hour < 24 &&
    minute < 60;
  return valid ? time : undefined;
}

/** Liest den TIFF-Block eines EXIF-Eintrags; Kaputtes wird übergangen. */
export function parseExif(data: Buffer): Exif {
  const result: Exif = { orientation: 1 };
  const order = data.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return result;
  const little = order === 'II';
  const fits = (at: number, length: number) =>
    at >= 0 && at + length <= data.length;
  const u16 = (at: number) =>
    !fits(at, 2) ? 0 : little ? data.readUInt16LE(at) : data.readUInt16BE(at);
  const u32 = (at: number) =>
    !fits(at, 4) ? 0 : little ? data.readUInt32LE(at) : data.readUInt32BE(at);

  /** Kennung → Lage des Werts. */
  const directory = (offset: number) => {
    const entries = new Map<number, { at: number; count: number }>();
    if (offset < 8 || !fits(offset, 2)) return entries;
    const total = Math.min(u16(offset), MAX_ENTRIES);
    for (let i = 0; i < total; i += 1) {
      const entry = offset + 2 + i * 12;
      if (!fits(entry, 12)) break;
      const type = u16(entry + 2);
      const count = u32(entry + 4);
      const size = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type] ?? 0;
      const length = size * count;
      const at = length <= 4 ? entry + 8 : u32(entry + 8);
      if (length && fits(at, length)) entries.set(u16(entry), { at, count });
    }
    return entries;
  };
  type Entries = ReturnType<typeof directory>;
  const text = (entries: Entries, tag: number) => {
    const found = entries.get(tag);
    if (!found) return undefined;
    const end = found.at + Math.min(found.count, 128);
    const raw = data.toString('utf8', found.at, end).split('\0')[0] ?? '';
    return raw.replace(/\p{Cc}/gu, '').trim() || undefined;
  };
  const pointer = (entries: Entries, tag: number) => {
    const found = entries.get(tag);
    return found ? u32(found.at) : 0;
  };
  const degrees = (entries: Entries, tag: number) => {
    const found = entries.get(tag);
    if (!found || found.count < 3 || !fits(found.at, 24)) return undefined;
    let value = 0;
    for (let i = 0; i < 3; i += 1) {
      const denominator = u32(found.at + i * 8 + 4);
      if (!denominator) return undefined;
      value += u32(found.at + i * 8) / denominator / 60 ** i;
    }
    return value;
  };

  if (u16(2) !== 42) return result;
  const main = directory(u32(4));
  const orientation = main.get(0x0112);
  const turned = orientation ? u16(orientation.at) : 1;
  if (turned >= 1 && turned <= 8) result.orientation = turned;

  const exif = directory(pointer(main, 0x8769));
  const date =
    text(exif, 0x9003) ?? text(exif, 0x9004) ?? text(main, 0x0132) ?? '';
  const takenAt = parseDate(date);
  if (takenAt !== undefined) result.takenAt = takenAt;

  const make = text(main, 0x010f);
  const model = text(main, 0x0110);
  const camera =
    make && model && !model.toLowerCase().startsWith(make.toLowerCase())
      ? `${make} ${model}`
      : (model ?? make);
  if (camera) result.camera = camera;

  const gps = directory(pointer(main, 0x8825));
  const latitude = degrees(gps, 2);
  const longitude = degrees(gps, 4);
  if (
    latitude !== undefined &&
    longitude !== undefined &&
    latitude <= 90 &&
    longitude <= 180 &&
    (latitude || longitude)
  ) {
    result.latitude = text(gps, 1) === 'S' ? -latitude : latitude;
    result.longitude = text(gps, 3) === 'W' ? -longitude : longitude;
  }
  return result;
}

const exifBlock = (data: Buffer) =>
  parseExif(
    data.toString('latin1', 0, 6) === 'Exif\0\0' ? data.subarray(6) : data,
  );

async function jpegInfo(read: Read): Promise<PhotoInfo | undefined> {
  let exif: Exif = { orientation: 1 };
  let offset = 2;
  for (let i = 0; i < MAX_BLOCKS; i += 1) {
    const head = await read(offset, 4);
    if (head.length < 4 || head[0] !== 0xff) return undefined;
    const marker = head[1] ?? 0;
    // Füllbytes vor einer Markierung.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const length = head.readUInt16BE(2);
    if (marker === 0xda || marker === 0xd9 || length < 2) return undefined;
    if (marker === 0xe1) {
      const data = await read(offset + 4, length - 2);
      if (data.toString('latin1', 0, 6) === 'Exif\0\0') exif = exifBlock(data);
    }
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      const frame = await read(offset + 4, 5);
      if (frame.length < 5) return undefined;
      return {
        format: 'jpeg',
        height: frame.readUInt16BE(1),
        width: frame.readUInt16BE(3),
        ...exif,
      };
    }
    offset += 2 + length;
  }
  return undefined;
}

async function pngInfo(read: Read): Promise<PhotoInfo | undefined> {
  const head = await read(8, 16);
  if (head.length < 16 || head.toString('latin1', 4, 8) !== 'IHDR') {
    return undefined;
  }
  const info: PhotoInfo = {
    format: 'png',
    width: head.readUInt32BE(8),
    height: head.readUInt32BE(12),
    orientation: 1,
  };
  let offset = 8;
  for (let i = 0; i < MAX_BLOCKS; i += 1) {
    const chunk = await read(offset, 8);
    if (chunk.length < 8) break;
    const length = chunk.readUInt32BE(0);
    const type = chunk.toString('latin1', 4, 8);
    if (type === 'IDAT' || type === 'IEND') break;
    if (type === 'eXIf' && length <= MAX_EXIF) {
      return { ...info, ...exifBlock(await read(offset + 8, length)) };
    }
    offset += 12 + length;
  }
  return info;
}

async function webpInfo(read: Read): Promise<PhotoInfo | undefined> {
  let size: { width: number; height: number } | undefined;
  let exif: Exif = { orientation: 1 };
  let offset = 12;
  for (let i = 0; i < MAX_BLOCKS; i += 1) {
    const chunk = await read(offset, 8);
    if (chunk.length < 8) break;
    const type = chunk.toString('latin1', 0, 4);
    const length = chunk.readUInt32LE(4);
    const data = await read(offset + 8, 10);
    if (type === 'VP8X' && data.length === 10) {
      size = {
        width: data.readUIntLE(4, 3) + 1,
        height: data.readUIntLE(7, 3) + 1,
      };
    } else if (type === 'VP8 ' && data.length === 10) {
      size ??= {
        width: data.readUInt16LE(6) & 0x3fff,
        height: data.readUInt16LE(8) & 0x3fff,
      };
    } else if (type === 'VP8L' && data.length >= 5) {
      const bits = data.readUInt32LE(1);
      size ??= {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    } else if (type === 'EXIF' && length <= MAX_EXIF) {
      exif = exifBlock(await read(offset + 8, length));
    }
    offset += 8 + length + (length % 2);
  }
  return size && { format: 'webp', ...size, ...exif };
}

/** Erkennt am Inhalt, nicht am Namen; `undefined` für alles andere. */
export async function readPhotoInfo(
  file: string,
): Promise<PhotoInfo | undefined> {
  const handle = await fs.open(file, 'r');
  try {
    const read: Read = async (offset, length) => {
      const buffer = Buffer.alloc(Math.min(length, MAX_EXIF));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return buffer.subarray(0, bytesRead);
    };
    const head = await read(0, 12);
    const magic = head.toString('latin1');
    let info: PhotoInfo | undefined;
    if (head[0] === 0xff && head[1] === 0xd8) info = await jpegInfo(read);
    else if (magic.startsWith('\x89PNG\r\n\x1a\n')) info = await pngInfo(read);
    else if (magic.startsWith('RIFF') && magic.slice(8) === 'WEBP') {
      info = await webpInfo(read);
    } else if (/^GIF8[79]a/.test(magic) && head.length >= 10) {
      info = {
        format: 'gif',
        width: head.readUInt16LE(6),
        height: head.readUInt16LE(8),
        orientation: 1,
      };
    }
    return info?.width && info.height ? info : undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Entfernt alle Zusatzblöcke außer JFIF. Neuere ffmpeg-Versionen schreiben
 * EXIF aus der Quelle mit; darin könnten Ort und Kamera stehen.
 */
export function stripJpeg(data: Buffer): Buffer {
  const parts = [data.subarray(0, 2)];
  let offset = 2;
  while (offset + 4 <= data.length && data[offset] === 0xff) {
    const marker = data[offset + 1] ?? 0;
    if (marker === 0xda) break;
    const end = offset + 2 + data.readUInt16BE(offset + 2);
    const extra = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!extra) parts.push(data.subarray(offset, end));
    offset = end;
  }
  parts.push(data.subarray(offset));
  return Buffer.concat(parts);
}

/** EXIF-Drehung als ffmpeg-Filter, damit jede Version gleich arbeitet. */
const TURNS: Record<number, string[]> = {
  2: ['hflip'],
  3: ['hflip', 'vflip'],
  4: ['vflip'],
  5: ['transpose=0'],
  6: ['transpose=1'],
  7: ['transpose=3'],
  8: ['transpose=2'],
};

const INPUT: Record<PhotoFormat, string[]> = {
  jpeg: ['-f', 'image2', '-pattern_type', 'none', '-c:v', 'mjpeg'],
  png: ['-f', 'image2', '-pattern_type', 'none', '-c:v', 'png'],
  webp: ['-f', 'image2', '-pattern_type', 'none', '-c:v', 'webp'],
  gif: ['-f', 'gif'],
};

/** Ein aufrechtes JPEG ohne Metadaten, höchstens `size` Pixel je Kante. */
export async function renderPhoto(
  tools: Tools,
  source: string,
  target: string,
  size: number,
): Promise<void> {
  const info = await readPhotoInfo(source);
  if (!info || info.width * info.height > MAX_PHOTO_PIXELS) {
    throw new MediaError('Dieses Bild lässt sich nicht lesen.');
  }
  const filters = [
    ...(TURNS[info.orientation] ?? []),
    `scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease`,
    'format=yuvj420p',
  ];
  // Das Format steht fest, damit ffmpeg nichts anderes aus der Datei errät.
  await run(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-noautorotate',
      ...INPUT[info.format],
      '-i',
      `file:${source}`,
      '-frames:v',
      '1',
      '-map_metadata',
      '-1',
      '-vf',
      filters.join(','),
      '-c:v',
      'mjpeg',
      '-q:v',
      '4',
      '-f',
      'image2',
      '-update',
      '1',
      `file:${target}`,
    ],
    { timeoutMs: 60_000, background: true },
  );
  await fs.writeFile(target, stripJpeg(await fs.readFile(target)));
}
