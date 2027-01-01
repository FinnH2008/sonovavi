import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { NotFoundError, ValidationError, type ImageKind } from '@sonovavi/core';
import type { ImageRow, ItemRow, MediaFile, Store } from '@sonovavi/db';
import { encodeBlurhash, grabFrame, sharp, type Tools } from '@sonovavi/media';
import type { DataPaths, ImageRequest, ImageService } from '../context.js';
import { dominantColors, hex, luminance, type Rgb } from './colors.js';
import { downloadImage, type Transport } from './download.js';
import { drawPoster } from './poster.js';

export interface ImageDeps {
  store: Store;
  tools: Tools;
  log: FastifyBaseLogger;
  paths: DataPaths;
  /** Für Tests austauschbar; sonst https mit Schutz vor inneren Adressen. */
  transport?: Transport;
  /** Obergrenze des Größen-Zwischenspeichers in Bytes. */
  cacheLimit?: number;
}

const CACHE_LIMIT = 2 * 1024 ** 3;
const PRUNE_EVERY_MS = 3_600_000;
const MAX_SIDE = 3840;
const MAX_LOCAL_BYTES = 25 * 1024 * 1024;
const PARALLEL_RENDERS = 4;

const MIME = {
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  png: 'image/png',
} as const;

const snap = (value: number | undefined) =>
  value ? Math.min(MAX_SIDE, Math.ceil(value / 16) * 16) : undefined;

async function writeAtomic(target: string, data: Buffer): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(temp, data);
  await fs.rename(temp, target);
}

const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return (
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  );
};

/** Zeitpunkt für ein Szenenbild: hell und farbig, aber vor dem Finale. */
export function bestMoment(colors: Uint8Array, durationMs: number): number {
  const count = Math.floor(colors.length / 3);
  let best: { at: number; score: number } | undefined;
  for (let i = Math.floor(count * 0.1); i < count * 0.6; i += 1) {
    const color: Rgb = [
      colors[i * 3] ?? 0,
      colors[i * 3 + 1] ?? 0,
      colors[i * 3 + 2] ?? 0,
    ];
    const light = luminance(color);
    const max = Math.max(...color);
    const saturation = max ? (max - Math.min(...color)) / max : 0;
    if (light < 0.12) continue;
    const score = saturation * 0.6 + (1 - Math.abs(light - 0.45) * 2);
    if (!best || score > best.score) {
      best = { at: (i + 0.5) / count, score };
    }
  }
  return Math.round((best?.at ?? 0.2) * durationMs);
}

export function createImages(deps: ImageDeps): ImageService {
  const { store, tools, log, paths } = deps;
  const rendering = new Map<string, Promise<void>>();
  const waiting: (() => void)[] = [];
  let active = 0;
  let prunedAt = 0;

  async function limited<T>(work: () => Promise<T>): Promise<T> {
    if (active >= PARALLEL_RENDERS) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else active += 1;
    try {
      return await work();
    } finally {
      // Der Platz geht direkt an den Nächsten, ohne frei zu werden.
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }

  async function prune(): Promise<void> {
    const entries = await fs.readdir(paths.imageCache, {
      recursive: true,
      withFileTypes: true,
    });
    const files: { file: string; size: number; time: number }[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat) files.push({ file, size: stat.size, time: stat.mtimeMs });
    }
    let total = files.reduce((sum, entry) => sum + entry.size, 0);
    const limit = deps.cacheLimit ?? CACHE_LIMIT;
    for (const entry of files.sort((a, b) => a.time - b.time)) {
      if (total <= limit) break;
      await fs.rm(entry.file, { force: true });
      total -= entry.size;
    }
  }

  /** Lokale Bilder nur aus Mediathek und Datenordner, nie beliebige Dateien. */
  async function readLocal(file: string): Promise<Buffer> {
    const real = await fs.realpath(file);
    const roots = [
      paths.images,
      paths.imageCache,
      ...store.libraries.list().flatMap((library) => library.paths),
    ];
    const resolved = await Promise.all(
      roots.map((root) => fs.realpath(root).catch(() => path.resolve(root))),
    );
    if (!resolved.some((root) => inside(root, real))) {
      throw new ValidationError('Das Bild liegt außerhalb der Mediathek.');
    }
    if ((await fs.stat(real)).size > MAX_LOCAL_BYTES) {
      throw new ValidationError('Das Bild ist größer als 25 MB.');
    }
    return fs.readFile(real);
  }

  async function load(url: string): Promise<Buffer> {
    return path.isAbsolute(url)
      ? readLocal(url)
      : downloadImage(url, deps.transport);
  }

  async function importBuffer(
    itemId: string,
    kind: ImageKind,
    data: Buffer,
    provider: string,
    position = 0,
  ): Promise<ImageRow> {
    if (!store.items.get(itemId)) throw new NotFoundError();
    const meta = await sharp(data)
      .metadata()
      .catch(() => {
        throw new ValidationError('Die Datei ist kein lesbares Bild.');
      });
    let stored = data;
    let ext: string;
    if (meta.format === 'jpeg') ext = 'jpg';
    else if (meta.format === 'png' || meta.format === 'webp') ext = meta.format;
    else if (meta.format === 'svg') {
      throw new ValidationError('SVG-Bilder werden nicht übernommen.');
    } else {
      ext = meta.hasAlpha ? 'png' : 'jpg';
      stored = await sharp(data)
        .toFormat(ext === 'png' ? 'png' : 'jpeg')
        .toBuffer();
    }
    const tag = createHash('sha256').update(stored).digest('hex').slice(0, 16);
    const target = path.join(
      paths.images,
      itemId.slice(0, 2),
      itemId,
      `${kind}-${position}-${tag}.${ext}`,
    );
    const size = await sharp(stored).metadata();
    // EXIF-Drehung vertauscht die Maße, sobald das Bild ausgeliefert wird.
    const turned = (size.orientation ?? 1) >= 5;
    const width = (turned ? size.height : size.width) ?? 0;
    const height = (turned ? size.width : size.height) ?? 0;
    const small = await sharp(stored)
      .rotate()
      .resize(32, 32, { fit: 'inside' })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ratio = width / Math.max(1, height);
    const blurhash = encodeBlurhash(
      new Uint8ClampedArray(small.data),
      small.info.width,
      small.info.height,
      ratio > 1.15 ? 4 : 3,
      ratio < 0.87 ? 4 : 3,
    );
    await writeAtomic(target, stored);
    const previous = store.items.image(itemId, kind, position);
    store.items.setImage({
      item_id: itemId,
      kind,
      position,
      source: provider,
      path: target,
      width,
      height,
      blurhash,
      tag,
    });
    if (previous && previous.path !== target) {
      await fs.rm(previous.path, { force: true });
    }
    const row = store.items.image(itemId, kind, position);
    if (!row) throw new NotFoundError('Das Bild wurde nicht gespeichert.');
    return row;
  }

  async function render(
    sourcePath: string,
    tag: string,
    request: ImageRequest,
  ): Promise<{ path: string; mime: string }> {
    const extension = path.extname(sourcePath).toLowerCase();
    const format =
      request.format ??
      (extension === '.png' ? 'png' : extension === '.webp' ? 'webp' : 'jpeg');
    const width = snap(request.width);
    const height = snap(request.height);
    const fit = request.fit ?? 'inside';
    const quality = Math.min(100, Math.max(1, request.quality ?? 82));
    const target = path.join(
      paths.imageCache,
      tag.slice(0, 2),
      `${tag}-${width ?? 0}x${height ?? 0}-${fit}-${quality}.${format}`,
    );
    const result = { path: target, mime: MIME[format] };
    if (await fs.stat(target).catch(() => undefined)) return result;

    let job = rendering.get(target);
    if (!job) {
      job = limited(async () => {
        let box = { width, height };
        if (fit === 'cover' && width && height) {
          // Ohne Vergrößern muss der Zuschnitt kleiner werden, nicht schiefer.
          const meta = await sharp(sourcePath).metadata();
          const scale = Math.min(
            1,
            (meta.width ?? width) / width,
            (meta.height ?? height) / height,
          );
          box = {
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
          };
        }
        let pipeline = sharp(sourcePath).rotate();
        if (box.width || box.height) {
          pipeline = pipeline.resize({
            ...box,
            fit,
            withoutEnlargement: true,
          });
        }
        if (format === 'jpeg')
          pipeline = pipeline.flatten({ background: '#000' });
        await writeAtomic(
          target,
          await pipeline.toFormat(format, { quality }).toBuffer(),
        );
      }).finally(() => rendering.delete(target));
      rendering.set(target, job);
    }
    await job;
    if (Date.now() - prunedAt > PRUNE_EVERY_MS) {
      prunedAt = Date.now();
      prune().catch((error: unknown) =>
        log.warn({ err: error }, 'Bildspeicher ließ sich nicht aufräumen'),
      );
    }
    return result;
  }

  /** Erste Datei mit Laufzeit; bei Serien die der ersten Folge. */
  function fileOf(item: ItemRow): MediaFile | undefined {
    let ids = [item.id];
    if (item.type === 'series') {
      ids = store.items
        .list(
          {
            types: ['episode'],
            seriesId: item.id,
            sort: [{ key: 'number' }],
          },
          { userId: '', maxAge: null, libraryIds: null },
        )
        // Specials sehen oft anders aus als die Serie selbst.
        .sort(
          (a, b) =>
            Number(a.season_number === 0) - Number(b.season_number === 0),
        )
        .map((episode) => episode.id);
    }
    for (const id of ids) {
      const file = store.files.ofItem(id).find((entry) => entry.durationMs > 0);
      if (file) return file;
    }
    return undefined;
  }

  async function sceneImage(
    item: ItemRow,
    file: MediaFile,
    kinds: ImageKind[],
  ): Promise<void> {
    const light = store.files.light(file.id);
    const at = light
      ? bestMoment(light.colors, file.durationMs)
      : Math.round(file.durationMs * 0.2);
    await fs.mkdir(paths.imageCache, { recursive: true });
    const temp = path.join(
      paths.imageCache,
      `${randomBytes(8).toString('hex')}.jpg`,
    );
    try {
      await grabFrame(
        tools,
        file.path,
        at,
        temp,
        file.streams.find((stream) => stream.type === 'video'),
      );
      const data = await fs.readFile(temp);
      for (const kind of kinds) {
        await importBuffer(item.id, kind, data, 'film');
      }
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  /** Fehlt das Bild oder stammt es aus dem Film, darf es neu entstehen. */
  const open = (itemId: string, kind: ImageKind) => {
    const image = store.items.image(itemId, kind);
    return !image || image.source === 'film';
  };

  async function generateMissing(itemId: string): Promise<void> {
    const item = store.items.get(itemId);
    if (!item) return;
    const file = fileOf(item);
    const wanted: ImageKind[] = [];
    if (['movie', 'video', 'extra'].includes(item.type))
      wanted.push('backdrop');
    if (['episode', 'video'].includes(item.type)) wanted.push('thumb');
    const missing = wanted.filter((kind) => open(item.id, kind));
    if (file && missing.length) {
      try {
        await sceneImage(item, file, missing);
      } catch (error) {
        log.warn({ err: error, file: file.path }, 'Kein Szenenbild');
      }
    }
    if (
      ['movie', 'series', 'video'].includes(item.type) &&
      open(item.id, 'poster')
    ) {
      const light = file && store.files.light(file.id);
      const poster = await drawPoster({
        title: item.title,
        ...(item.year && { year: item.year }),
        ...(light && { light: light.colors }),
      });
      await importBuffer(item.id, 'poster', poster, 'film');
    }
  }

  async function updateColors(itemId: string): Promise<void> {
    const item = store.items.get(itemId);
    if (!item) return;
    const file = fileOf(item);
    const light = file && store.files.light(file.id);
    const backdrop = store.items.image(itemId, 'backdrop');
    const poster = store.items.image(itemId, 'poster');
    // Ein gezeichnetes Plakat ist selbst nur ein Abbild der Lichtspur.
    const picture =
      backdrop ??
      (poster && !(poster.source === 'film' && light) ? poster : undefined);
    let pixels: Uint8Array | undefined;
    if (picture) {
      pixels = await sharp(picture.path)
        .resize(64, 64, { fit: 'inside' })
        .flatten({ background: '#000' })
        .toColourspace('srgb')
        .raw()
        .toBuffer()
        .catch(() => undefined);
    }
    pixels ??= light?.colors;
    if (pixels) {
      store.items.patch(itemId, {
        colors: JSON.stringify(dominantColors(pixels).map(hex)),
      });
    }
  }

  return {
    async prune() {
      await prune().catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    },

    importBuffer,
    render,
    generateMissing,
    updateColors,

    async import(itemId, kind, source, position = 0) {
      try {
        return await importBuffer(
          itemId,
          kind,
          await load(source.url),
          source.provider,
          position,
        );
      } catch (error) {
        log.warn({ err: error, url: source.url }, 'Bild nicht übernommen');
        return undefined;
      }
    },

    async personImage(personId) {
      const person = store.items.getPerson(personId);
      if (!person) return undefined;
      if (
        person.image_path &&
        (await fs.stat(person.image_path).catch(() => undefined))
      ) {
        return person.image_path;
      }
      if (!person.image_url) return undefined;
      try {
        const data = await sharp(await load(person.image_url))
          .rotate()
          .resize({
            width: 600,
            height: 900,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 85 })
          .toBuffer();
        const target = path.join(
          paths.images,
          'people',
          personId.slice(0, 2),
          `${personId}.jpg`,
        );
        await writeAtomic(target, data);
        store.items.patchPerson(personId, { image_path: target });
        return target;
      } catch (error) {
        log.warn({ err: error, personId }, 'Personenbild nicht ladbar');
        return undefined;
      }
    },
  };
}
