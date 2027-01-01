/** Chromecast: signierte Adressen, ihr Ablauf, ihre Grenzen und CORS. */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { ApiUser, PlayTicket } from '@sonovavi/core';
import { probeFile } from '@sonovavi/media';
import { redactUrl } from '../app.js';
import { createCastSigner, type CastClaims } from '../cast/token.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const claims: CastClaims = {
  playId: 'a'.repeat(32),
  userId: 'b'.repeat(32),
  loginId: 'c'.repeat(32),
  itemId: 'd'.repeat(32),
  fileId: 'e'.repeat(32),
  expiresAt: 10_000,
};

describe('Signatur', () => {
  const signer = createCastSigner();
  const token = signer.sign(claims);

  it('liest zurück, was signiert wurde', () => {
    expect(signer.verify(token, 9999)).toEqual(claims);
  });

  it('läuft ab', () => {
    expect(signer.verify(token, 10_000)).toBeUndefined();
  });

  it('erkennt Veränderungen', () => {
    const [payload = '', mac = ''] = token.split('.');
    const forged = Buffer.from(
      Buffer.from(payload, 'base64url')
        .toString()
        .replace('d'.repeat(32), 'f'.repeat(32)),
    ).toString('base64url');
    for (const bad of [
      `${forged}.${mac}`,
      `${payload}.${mac.slice(0, -1)}`,
      `${payload}.${mac}A`,
      `${token}.x`,
      payload,
      '',
    ]) {
      expect(signer.verify(bad, 0), bad).toBeUndefined();
    }
    expect(createCastSigner().verify(token, 0)).toBeUndefined();
  });

  it('erscheint nicht im Protokoll', () => {
    expect(redactUrl(`/api/cast/${token}/hls/0.ts`)).toBe(
      '/api/cast/***/hls/0.ts',
    );
  });
});

describe('Übertragen', () => {
  let server: TestServer;
  let data: Awaited<ReturnType<typeof seed>>;
  let admin: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  let guestId = '';

  const movie = (index: number) => {
    const found = data.movies[index];
    if (!found) throw new Error('Testdaten fehlen');
    return found;
  };
  const cast = (index = 0, extra: object = {}) =>
    guest.json<PlayTicket>('POST', `/api/play/${movie(index).item.id}`, {
      capabilities: {},
      cast: true,
      ...extra,
    });
  /** Ohne Cookie, so wie der Fernseher fragt. */
  const tv = (url: string, method: 'GET' | 'HEAD' | 'OPTIONS' = 'GET') =>
    server.app.inject({
      method,
      url,
      headers: { origin: 'https://www.gstatic.com', range: 'bytes=0-99' },
    });
  const patch = (body: object) =>
    admin.json<ApiUser>('PATCH', `/api/admin/users/${guestId}`, body);
  const login = async () => {
    guest = client(server);
    await guest.json('POST', '/api/auth/login', {
      name: 'Gast',
      password: 'geheim123',
    });
  };

  beforeAll(async () => {
    server = await testServer();
    admin = client(server);
    await admin.json('POST', '/api/setup', {
      name: 'Chefin',
      password: 'geheim123',
    });
    data = await seed(server);
    // Damit die Grenze des Kontos greift, gibt sich die Datei als groß aus.
    const probe = await probeFile(server.ctx.tools, movie(0).file.path);
    server.ctx.store.files.saveProbe(movie(0).file.id, {
      ...probe,
      bitrate: 8_000_000,
    });
    guestId = server.ctx.store.users.create({
      name: 'Gast',
      passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    }).id;
    server.ctx.store.items.setImage({
      item_id: movie(0).item.id,
      kind: 'poster',
      position: 0,
      source: 'test',
      path: movie(0).file.path,
      width: 1,
      height: 1,
      blurhash: null,
      tag: 'x',
    });
    await login();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await patch({ maxAge: null, maxBitrate: null, dailyMinutes: null });
  });
  afterAll(async () => {
    await server.close();
  });

  it('liefert die Datei ohne Anmeldung, mit CORS', async () => {
    const ticket = await cast();
    expect(ticket.url).toMatch(/^\/api\/cast\/[\w.-]+\/video$/);
    expect(ticket.image).toMatch(/\/image$/);
    const response = await tv(ticket.url);
    expect(response.statusCode).toBe(206);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    const preflight = await tv(ticket.url, 'OPTIONS');
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toContain(
      'Range',
    );
  });

  it('öffnet sonst nichts für fremde Seiten', async () => {
    const response = await guest.call('GET', `/api/stream/${movie(0).file.id}`);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    await cast();
    expect((await tv(`/api/stream/${movie(0).file.id}`)).statusCode).toBe(401);
  });

  it('gilt nur für die eigene Datei und nur unverändert', async () => {
    const ticket = await cast();
    const token = ticket.url.split('/')[3] ?? '';
    const [payload = '', mac = ''] = token.split('.');
    const other = Buffer.from(
      Buffer.from(payload, 'base64url')
        .toString()
        .replaceAll(movie(0).file.id, movie(1).file.id),
    ).toString('base64url');
    const response = await tv(`/api/cast/${other}.${mac}/video`);
    expect(response.statusCode).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    // Untertitel anderer Titel gibt es unter diesem Nachweis nicht.
    expect((await tv(`/api/cast/${token}/subtitles/99.vtt`)).statusCode).toBe(
      404,
    );
    expect((await tv(`/api/cast/${token}/hls/index.m3u8`)).statusCode).toBe(
      404,
    );
  });

  it('läuft ab, wenn niemand mehr meldet oder abruft', async () => {
    const ticket = await cast();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect((await tv(ticket.url)).statusCode).toBe(403);
  });

  it('endet mit der Vorstellung und mit der Anmeldung', async () => {
    const first = await cast();
    await guest.json('POST', `/api/play/session/${first.sessionId}/stop`, {
      positionMs: 0,
    });
    expect((await tv(first.url)).statusCode).toBe(403);

    const second = await cast();
    await guest.json('POST', '/api/auth/logout');
    expect((await tv(second.url)).statusCode).toBe(403);
    await login();
  });

  it('achtet auf Altersgrenze, Bitrate und Zeit auch nach dem Signieren', async () => {
    const ticket = await cast();
    await patch({ maxAge: 6 });
    expect((await tv(ticket.url)).statusCode).toBe(404);
    await patch({ maxAge: null, maxBitrate: 1_000_000 });
    expect((await tv(ticket.url)).statusCode).toBe(403);
    await patch({ maxBitrate: null, dailyMinutes: 1 });
    server.ctx.store.users.addWatchedMs(
      guestId,
      new Date().toLocaleDateString('sv'),
      120_000,
    );
    expect((await tv(ticket.url)).statusCode).toBe(403);
  });

  it('wandelt über der Grenze um und gibt die Originaldatei nicht her', async () => {
    await patch({ maxBitrate: 1_000_000 });
    const ticket = await cast();
    expect(ticket.isHls).toBe(true);
    const list = await tv(ticket.url);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('\n0.ts\n');
    const segment = await tv(ticket.url.replace('index.m3u8', '0.ts'));
    expect(segment.statusCode).toBe(200);
    expect(segment.headers['access-control-allow-origin']).toBe('*');
    expect(
      (await tv(ticket.url.replace('hls/index.m3u8', 'video'))).statusCode,
    ).toBe(404);
  });

  it('merkt sich den Stand wie beim Schauen im Browser', async () => {
    const ticket = await cast(3);
    const path = `/api/play/session/${ticket.sessionId}`;
    await guest.json('POST', `${path}/progress`, { positionMs: 0 });
    await guest.json('POST', `${path}/progress`, { positionMs: 2900 });
    await guest.json('POST', `${path}/stop`, { positionMs: 2900 });
    const again = await cast(3);
    expect(again.startMs).toBeGreaterThanOrEqual(0);
    expect(
      server.ctx.store.watching.get(guestId, movie(3).item.id),
    ).toBeDefined();
  });
});
