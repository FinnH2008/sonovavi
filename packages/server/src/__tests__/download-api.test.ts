import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiDownloads, ApiUser } from '@sonovavi/core';
import { probeFile } from '@sonovavi/media';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;
let kid: ReturnType<typeof client>;
let kidId = '';
let token = '';

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  data = await seed(server);
  kidId = server.ctx.store.users.create({
    name: 'Kind',
    passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    maxAge: 6,
  }).id;
  kid = client(server);
  await kid.json('POST', '/api/auth/login', {
    name: 'Kind',
    password: 'geheim123',
  });
  token = server.ctx.auth.createSession({
    userId: kidId,
    kind: 'jellyfin',
    client: 'Test',
    deviceName: 'Test',
    deviceId: 'test',
    appVersion: '1',
    ip: null,
  }).token;
});
afterAll(() => server.close());

const movie = (index: number) => {
  const found = data.movies[index];
  if (!found) throw new Error('Testdaten fehlen');
  return found;
};
const jellyfin = (url: string) =>
  kid.call('GET', url, undefined, { 'x-emby-token': token });
const allow = (canDownload: boolean) =>
  admin.json<ApiUser>('PATCH', `/api/admin/users/${kidId}`, { canDownload });

describe('Herunterladen', () => {
  it('liefert Datei, Ausschnitte und externe Untertitel', async () => {
    const { item, file } = movie(2);
    const subtitle = path.join(server.media, 'filme', 'Kinderfest.de.srt');
    await fs.writeFile(subtitle, '1\n00:00:00,000 --> 00:00:01,000\nHallo\n');
    const probe = await probeFile(server.ctx.tools, file.path);
    server.ctx.store.files.saveProbe(file.id, {
      ...probe,
      streams: [
        ...probe.streams,
        {
          index: 100,
          type: 'subtitle',
          codec: 'subrip',
          language: 'de',
          isDefault: false,
          isForced: false,
          externalPath: subtitle,
        },
      ],
    });
    const list = await kid.json<ApiDownloads>(
      'GET',
      `/api/items/${item.id}/downloads`,
    );
    const offered = list.entries[0]?.files[0];
    expect(offered?.subtitles).toHaveLength(1);
    const part = await kid.call('GET', offered?.url ?? '', undefined, {
      range: 'bytes=10-19',
    });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload).toHaveLength(10);
    expect(part.headers['content-disposition']).toContain(
      'filename="Kinderfest.mp4"',
    );
    const text = await kid.call('GET', offered?.subtitles[0]?.url ?? '');
    expect(text.body).toContain('Hallo');
  });

  it('bietet Staffeln je Folge an', async () => {
    const list = await admin.json<ApiDownloads>(
      'GET',
      `/api/items/${data.season.id}/downloads`,
    );
    expect(list.entries.map((entry) => entry.number)).toEqual([1, 2]);
  });

  it('achtet auf Altersgrenze und Bibliotheken', async () => {
    const { item, file } = movie(0);
    for (const url of [
      `/api/items/${item.id}/downloads`,
      `/api/items/${data.season.id}/downloads`,
      `/api/download/${file.id}`,
    ]) {
      expect((await kid.call('GET', url)).statusCode, url).toBe(404);
    }
    server.ctx.store.users.update(kidId, {
      library_ids: JSON.stringify([data.shows.id]),
    });
    const other = await kid.call('GET', `/api/download/${movie(2).file.id}`);
    expect(other.statusCode).toBe(404);
    server.ctx.store.users.update(kidId, { library_ids: null });
  });

  it('sperrt ohne Recht, ohne die Wiedergabe zu stören', async () => {
    const { item, file } = movie(2);
    expect((await allow(false)).canDownload).toBe(false);
    for (const url of [
      `/api/items/${item.id}/downloads`,
      `/api/download/${file.id}`,
      `/api/download/${file.id}?subtitle=100`,
    ]) {
      expect((await kid.call('GET', url)).statusCode, url).toBe(403);
    }
    expect((await jellyfin(`/Items/${item.id}/Download`)).statusCode).toBe(403);
    expect((await jellyfin(`/Items/${item.id}/File`)).statusCode).toBe(403);
    const me = await jellyfin('/Users/Me');
    expect(me.json<{ Policy: object }>().Policy).toMatchObject({
      EnableContentDownloading: false,
    });
    expect((await kid.call('GET', `/api/stream/${file.id}`)).statusCode).toBe(
      200,
    );
    await jellyfin(`/Items/${item.id}/PlaybackInfo`);
    expect((await jellyfin(`/Items/${item.id}/File`)).statusCode).toBe(200);
    expect((await jellyfin(`/Items/${item.id}/Download`)).statusCode).toBe(403);
    await allow(true);
    expect((await jellyfin(`/Items/${item.id}/Download`)).statusCode).toBe(200);
  });

  it('erlaubt Verwaltern immer und kodiert Umlaute', async () => {
    const { file } = movie(1);
    const target = path.join(server.media, 'filme', "Über (Bob's) Haus.mp4");
    await fs.rename(file.path, target);
    server.ctx.store.media.setRestored(file.id, target);
    const me = server.ctx.store.users.getByName('Chefin');
    server.ctx.store.users.update(me?.id ?? '', { can_download: 0 });
    const response = await admin.call('HEAD', `/api/download/${file.id}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="_ber (Bob\'s) Haus.mp4"; ' +
        "filename*=UTF-8''%C3%9Cber%20%28Bob%27s%29%20Haus.mp4",
    );
  });
});
