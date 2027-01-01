import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiPhotoAlbums, ApiPhotoPage, AppState } from '@sonovavi/core';
import { parseExif, readPhotoInfo, stripJpeg } from '@sonovavi/media';
import { scanPhotos } from '../photos/scan.js';
import { client, testServer, type TestServer } from './api-helpers.js';
import { exif, makePhoto } from './exif-helpers.js';

const PASSWORD = 'geheim123';

describe('EXIF', () => {
  it('liest Datum, Drehung, Kamera und Ort', () => {
    const found = parseExif(
      exif({
        orientation: 6,
        date: '2024:05:03 14:30:00',
        make: 'Testwerk',
        gps: true,
      }),
    );
    expect(found).toMatchObject({
      orientation: 6,
      takenAt: Date.UTC(2024, 4, 3, 14, 30),
      camera: 'Testwerk',
    });
    expect(found.latitude).toBeCloseTo(52.52);
    expect(found.longitude).toBeCloseTo(-13.4);
  });

  it('übersteht Kaputtes und Unsinn', () => {
    const good = exif({ date: '2024:13:40 99:00:00', gps: true });
    expect(parseExif(good).takenAt).toBeUndefined();
    for (let cut = 0; cut < good.length; cut += 7) {
      expect(() => parseExif(good.subarray(0, cut))).not.toThrow();
    }
    const noise = Buffer.alloc(4000, 0xff);
    noise.write('II*\0');
    expect(parseExif(noise)).toEqual({ orientation: 1 });
  });

  it('erkennt Formate am Inhalt', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'sonovavi-exif-'));
    for (const name of ['a.png', 'a.gif', 'a.webp']) {
      const file = await makePhoto(path.join(folder, name));
      expect(await readPhotoInfo(file)).toMatchObject({
        width: 64,
        height: 32,
      });
    }
    const text = path.join(folder, 'liste.jpg');
    await fs.writeFile(text, '#EXTM3U\nhttp://example.invalid/a.ts\n');
    expect(await readPhotoInfo(text)).toBeUndefined();
    await fs.rm(folder, { recursive: true, force: true });
  });
});

describe('Fotobibliothek', () => {
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let user: ReturnType<typeof client>;
  let userId = '';
  let libraryId = '';
  let folder = '';
  let token = '';

  const scan = async () => {
    const library = server.ctx.store.libraries.get(libraryId);
    if (!library) throw new Error('Testdaten fehlen');
    await scanPhotos(
      server.ctx,
      library,
      new AbortController().signal,
      () => undefined,
    );
  };
  const timeline = (who = admin) =>
    who.json<ApiPhotoPage>('GET', '/api/photos');
  const named = async (name: string, who = admin) => {
    const found = (await timeline(who)).items.find((p) => p.name === name);
    if (!found) throw new Error(`${name} fehlt`);
    return found;
  };
  const patch = (body: object) =>
    admin.json('PATCH', `/api/admin/users/${userId}`, body);

  beforeAll(async () => {
    server = await testServer();
    folder = path.join(server.media, 'fotos');
    await makePhoto(path.join(folder, 'Urlaub', 'Meer', 'quer.jpg'), {
      exif: exif({
        orientation: 6,
        date: '2024:05:03 14:30:00',
        make: 'Testwerk',
        gps: true,
      }),
    });
    await makePhoto(path.join(folder, 'Urlaub', 'sample.png'));
    await makePhoto(path.join(folder, 'wurzel.webp'));
    await fs.writeFile(path.join(folder, 'iphone.heic'), 'x');
    await fs.writeFile(path.join(folder, 'kaputt.jpg'), 'kein Bild');
    // Ein Verweis nach draußen darf nichts in die Mediathek holen.
    const outside = await makePhoto(path.join(server.root, 'geheim.jpg'));
    await fs.symlink(outside, path.join(folder, 'verweis.jpg'));

    admin = client(server);
    await admin.json('POST', '/api/setup', {
      name: 'Chefin',
      password: PASSWORD,
    });
    libraryId = server.ctx.store.libraries.create({
      name: 'Bilder',
      kind: 'photos',
      paths: [folder],
    }).id;
    await scan();
    userId = server.ctx.store.users.create({
      name: 'Gast',
      passwordHash: await server.ctx.auth.hashSecret(PASSWORD),
    }).id;
    user = client(server);
    await user.json('POST', '/api/auth/login', {
      name: 'Gast',
      password: PASSWORD,
    });
    token = server.ctx.auth.createSession({
      userId,
      kind: 'jellyfin',
      client: 'Test',
      deviceName: 'Test',
      deviceId: 'test',
      appVersion: '1',
      ip: null,
    }).token;
  });
  afterAll(() => server.close());

  it('sortiert nach Aufnahmedatum und kennt die Maße nach der Drehung', async () => {
    const page = await timeline();
    expect(page.total).toBe(3);
    expect(page.items.map((p) => p.name)).toContain('sample.png');
    expect(await named('quer.jpg')).toMatchObject({
      width: 32,
      height: 64,
      takenAt: Date.UTC(2024, 4, 3, 14, 30),
      album: 'Urlaub/Meer',
    });
  });

  it('bildet Ordner als Alben ab', async () => {
    const albums = (name: string) =>
      admin.json<ApiPhotoAlbums>(
        'GET',
        `/api/photos/albums?library=${libraryId}&folder=${name}`,
      );
    const root = await albums('');
    expect(root.items.map((p) => p.name)).toEqual(['wurzel.webp']);
    expect(root.albums).toMatchObject([{ name: 'Urlaub', count: 2 }]);
    expect((await albums('Urlaub')).albums).toMatchObject([
      { folder: 'Urlaub/Meer', count: 1 },
    ]);
    expect((await albums('../..')).total).toBe(0);
  });

  it('zeigt Ort und Original nur der Verwaltung', async () => {
    const mine = await named('quer.jpg');
    expect(mine.location?.latitude).toBeCloseTo(52.52);
    expect((await admin.call('GET', mine.original ?? '')).statusCode).toBe(200);
    const theirs = await named('quer.jpg', user);
    expect(theirs).not.toHaveProperty('location');
    expect(theirs).not.toHaveProperty('original');
    expect(
      (await user.call('GET', `/api/photos/${theirs.id}/original`)).statusCode,
    ).toBe(403);
    const albums = await user.call(
      'GET',
      `/api/photos/albums?library=${libraryId}&folder=Urlaub/Meer`,
    );
    expect(albums.body).not.toMatch(/latitude|original|fotos/);
  });

  it('erzeugt aufrechte Vorschauen ohne Metadaten', async () => {
    const photo = await named('quer.jpg');
    const source = path.join(folder, 'Urlaub', 'Meer', 'quer.jpg');
    const original = await fs.readFile(source);
    for (const url of [photo.thumb, photo.preview]) {
      const response = await user.call('GET', url);
      expect(response.statusCode).toBe(200);
      const body = response.rawPayload;
      expect(body.includes('Exif')).toBe(false);
      expect(body.includes('Testwerk')).toBe(false);
      const target = path.join(server.root, 'vorschau.jpg');
      await fs.writeFile(target, body);
      expect(await readPhotoInfo(target)).toMatchObject({
        width: 32,
        height: 64,
        orientation: 1,
      });
    }
    expect(await fs.readFile(source)).toEqual(original);
  });

  it('entfernt auch nachträglich geschriebenes EXIF', async () => {
    const data = await fs.readFile(
      path.join(folder, 'Urlaub', 'Meer', 'quer.jpg'),
    );
    expect(stripJpeg(data).includes('Testwerk')).toBe(false);
  });

  it('liefert nichts, was nach dem Einlesen nach draußen zeigt', async () => {
    const photo = await named('wurzel.webp');
    const file = path.join(folder, 'wurzel.webp');
    await fs.rename(file, `${file}.alt`);
    await fs.symlink(path.join(server.root, 'geheim.jpg'), file);
    expect((await admin.call('GET', photo.thumb)).statusCode).toBe(404);
    expect((await admin.call('GET', photo.original ?? '')).statusCode).toBe(
      404,
    );
    await fs.rm(file);
    await fs.rename(`${file}.alt`, file);
  });

  it('achtet Bibliotheksrechte, Altersgrenze und Anmeldung', async () => {
    const photo = await named('quer.jpg');
    const status = async (url: string) =>
      (await user.call('GET', url)).statusCode;
    expect((await client(server).call('GET', photo.thumb)).statusCode).toBe(
      401,
    );

    for (const hidden of [{ libraryIds: [] }, { maxAge: 12 }]) {
      await patch(hidden);
      expect((await timeline(user)).total).toBe(0);
      expect(await status(photo.thumb)).toBe(404);
      expect(await status(`/api/photos/albums?library=${libraryId}`)).toBe(404);
      expect(
        (await user.json<AppState>('GET', '/api/state')).libraries,
      ).toEqual([]);
      await patch({ libraryIds: null, maxAge: null });
    }
    // Einzeln zugewiesen sieht auch ein Kinderkonto die Fotos.
    await patch({ libraryIds: [libraryId], maxAge: 12 });
    expect((await timeline(user)).total).toBe(3);
    await patch({ libraryIds: null, maxAge: null });
  });

  it('bleibt aus Titelansichten, Suche und Jellyfin heraus', async () => {
    for (const url of ['/api/items', '/api/items?search=quer']) {
      const response = await admin.call('GET', url);
      expect(response.body).not.toContain('quer');
    }
    const views = await user.call('GET', '/UserViews', undefined, {
      'x-emby-token': token,
    });
    expect(views.statusCode).toBe(200);
    expect(views.body).not.toContain('Bilder');
  });

  it('räumt Gelöschtes auf, aber nicht bei fehlendem Ordner', async () => {
    const photo = await named('sample.png');
    await user.call('GET', photo.thumb);
    const cache = path.join(server.ctx.paths.photos, photo.id);
    await expect(fs.stat(cache)).resolves.toBeDefined();

    const away = `${folder}-weg`;
    await fs.rename(folder, away);
    await scan();
    expect((await timeline()).total).toBe(3);
    await fs.rename(away, folder);

    await fs.rm(path.join(folder, 'Urlaub', 'sample.png'));
    await scan();
    expect((await timeline()).total).toBe(2);
    await expect(fs.stat(cache)).rejects.toThrow();

    const rest = await named('quer.jpg');
    await user.call('GET', rest.thumb);
    await admin.json('DELETE', `/api/admin/libraries/${libraryId}`);
    await expect(
      fs.stat(path.join(server.ctx.paths.photos, rest.id)),
    ).rejects.toThrow();
  });
});
