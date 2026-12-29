import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValidationError } from '@sonovavi/core';
import { sharp } from '@sonovavi/media';
import { isPublicAddress, type Transport } from '../images/download.js';
import { harness, video, waitFor, type Harness } from './scan-helpers.js';

const picture = (
  width: number,
  height: number,
  color = '#c03020',
  format: 'jpeg' | 'png' = 'jpeg',
) =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .toFormat(format)
    .toBuffer();

const replies: Record<
  string,
  { status: number; headers: Record<string, string>; data?: () => Buffer[] }
> = {};
const requested: string[] = [];
const transport: Transport = async (url) => {
  requested.push(url.href);
  const reply = replies[url.pathname] ?? { status: 404, headers: {} };
  return {
    status: reply.status,
    headers: reply.headers,
    body: Readable.from(reply.data?.() ?? []),
    close: () => undefined,
  };
};

describe('Bilder', () => {
  let h: Harness;
  let itemId: string;

  beforeAll(async () => {
    h = await harness({ images: { transport } });
    itemId = h.store.items.create({ type: 'movie', title: 'Probe' }).id;
  });
  afterAll(() => h.close());

  it('speichert, misst und ersetzt Bilder', async () => {
    const first = await h.images.importBuffer(
      itemId,
      'poster',
      await picture(200, 300),
      'tmdb',
    );
    expect(first).toMatchObject({ width: 200, height: 300, source: 'tmdb' });
    expect(first.blurhash?.length).toBeGreaterThan(5);
    expect(first.path).toBe(
      path.join(
        h.paths.images,
        itemId.slice(0, 2),
        itemId,
        `poster-0-${first.tag}.jpg`,
      ),
    );
    const second = await h.images.importBuffer(
      itemId,
      'poster',
      await picture(100, 150, '#2040c0'),
      'fanart',
    );
    expect(second.tag).not.toBe(first.tag);
    await expect(fs.stat(first.path)).rejects.toThrow();
    await expect(
      h.images.importBuffer(itemId, 'logo', Buffer.from('nein'), 'x'),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('verkleinert in 16er-Schritten, vergrößert nie und legt zusammen', async () => {
    const row = await h.images.importBuffer(
      itemId,
      'backdrop',
      await picture(640, 360),
      'tmdb',
    );
    const size = async (file: string) => {
      const meta = await sharp(file).metadata();
      return [meta.width, meta.height];
    };
    const [a, b] = await Promise.all([
      h.images.render(row.path, row.tag, { width: 310 }),
      h.images.render(row.path, row.tag, { width: 320 }),
    ]);
    expect(a).toEqual(b);
    expect(a.mime).toBe('image/jpeg');
    expect(await size(a.path)).toEqual([320, 180]);
    const big = await h.images.render(row.path, row.tag, {
      width: 4000,
      format: 'webp',
    });
    expect(await size(big.path)).toEqual([640, 360]);
    const square = await h.images.render(row.path, row.tag, {
      width: 1000,
      height: 1000,
      fit: 'cover',
    });
    expect(await size(square.path)).toEqual([360, 360]);
  });

  it('hält den Größenspeicher unter seiner Grenze', async () => {
    const small = await harness({ images: { cacheLimit: 1 } });
    const id = small.store.items.create({ type: 'movie', title: 'Voll' }).id;
    const row = await small.images.importBuffer(
      id,
      'poster',
      await picture(64, 96),
      'tmdb',
    );
    const cached = await small.images.render(row.path, row.tag, { width: 32 });
    await waitFor(() => !existsSync(cached.path), 5000);
    await small.close();
  });

  it('lädt nur über https aus dem öffentlichen Netz', async () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.0.1',
      '169.254.169.254',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    const before = requested.length;
    for (const url of [
      'http://bild.test/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://[::1]/a.jpg',
      'https://localhost/a.jpg',
    ]) {
      expect(
        await h.images.import(itemId, 'thumb', { url, provider: 'x' }),
      ).toBeUndefined();
    }
    expect(requested.length).toBe(before);
  });

  it('prüft Weiterleitungen, Art und Größe', async () => {
    const data = await picture(64, 36);
    replies['/gut.jpg'] = {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      data: () => [data],
    };
    replies['/um'] = { status: 302, headers: { location: '/gut.jpg' } };
    replies['/innen'] = {
      status: 302,
      headers: { location: 'https://192.168.1.1/x.jpg' },
    };
    replies['/seite'] = {
      status: 200,
      headers: { 'content-type': 'text/html' },
      data: () => [data],
    };
    replies['/riesig'] = {
      status: 200,
      headers: { 'content-type': 'image/png' },
      data: () => Array.from({ length: 26 }, () => Buffer.alloc(1024 * 1024)),
    };
    const load = (file: string) =>
      h.images.import(itemId, 'thumb', {
        url: `https://bild.test${file}`,
        provider: 'tmdb',
      });
    expect(await load('/um')).toMatchObject({ width: 64, source: 'tmdb' });
    for (const file of ['/innen', '/seite', '/riesig', '/fehlt']) {
      expect(await load(file), file).toBeUndefined();
    }
    expect(requested).not.toContain('https://192.168.1.1/x.jpg');
  });

  it('nimmt lokale Dateien nur aus der Mediathek', async () => {
    const outside = path.join(h.base, 'geheim.jpg');
    const insideFile = path.join(h.media, 'poster.jpg');
    await fs.writeFile(outside, await picture(20, 30));
    await fs.writeFile(insideFile, await picture(20, 30));
    h.store.libraries.create({
      name: 'F',
      kind: 'movies',
      paths: [h.media],
    });
    const load = (url: string) =>
      h.images.import(itemId, 'banner', { url, provider: 'local' });
    expect(await load(outside)).toBeUndefined();
    expect(await load(insideFile)).toMatchObject({ width: 20 });
  });

  it('lädt Personenbilder einmal', async () => {
    h.store.items.setCredits(itemId, [
      { name: 'Ada', kind: 'actor', imageUrl: 'https://bild.test/gut.jpg' },
    ]);
    const personId = h.store.items.creditsOf(itemId)[0]?.person_id ?? '';
    const first = await h.images.personImage(personId);
    const count = requested.length;
    expect(await h.images.personImage(personId)).toBe(first);
    expect(requested.length).toBe(count);
  });

  it('erzeugt Fehlendes aus dem Film und lässt Echtes danach gewinnen', async () => {
    const file = await video(path.join(h.media, 'film.mp4'), { seconds: 5 });
    const item = h.store.items.create({
      type: 'movie',
      title: 'Über alle Berge',
      year: 1999,
    });
    const row = h.store.files.create({
      itemId: item.id,
      path: file,
      size: 1,
      mtimeMs: 1,
    });
    h.store.files.saveProbe(row.id, {
      container: 'mp4',
      durationMs: 5000,
      bitrate: 1,
      streams: [],
      chapters: [],
      tags: {},
    });
    await h.images.generateMissing(item.id);
    await h.images.updateColors(item.id);
    const poster = h.store.items.image(item.id, 'poster');
    expect(poster).toMatchObject({
      width: 1000,
      height: 1500,
      source: 'film',
    });
    expect(h.store.items.image(item.id, 'backdrop')?.source).toBe('film');
    const colors = JSON.parse(
      h.store.items.get(item.id)?.colors ?? '[]',
    ) as string[];
    expect(colors).toHaveLength(3);
    expect(colors.every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);

    await h.images.importBuffer(
      item.id,
      'poster',
      await picture(200, 300),
      'tmdb',
    );
    await h.images.generateMissing(item.id);
    expect(h.store.items.image(item.id, 'poster')?.source).toBe('tmdb');
  });
});
