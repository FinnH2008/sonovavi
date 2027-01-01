import { createHash, createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApiKeyCreated,
  ApiNotices,
  ApiWebhook,
  WebhookResult,
} from '@sonovavi/core';
import { addedData } from '../webhooks/payloads.js';
import { createWebhooks, signature } from '../webhooks/service.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';

let server: TestServer;
let admin: ReturnType<typeof client>;
let viewer: ReturnType<typeof client>;
let guest: ReturnType<typeof client>;
let data: Awaited<ReturnType<typeof seed>>;
let viewerId: string;

let sink: Server;
let sinkUrl: string;
let status = 200;
const received: { headers: IncomingHttpHeaders; body: string }[] = [];

beforeAll(async () => {
  sink = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      received.push({ headers: request.headers, body });
      response.writeHead(status).end();
    });
  });
  await new Promise<void>((done) => sink.listen(0, '127.0.0.1', done));
  sinkUrl = `http://127.0.0.1:${String((sink.address() as AddressInfo).port)}/`;

  server = await testServer();
  admin = client(server);
  viewer = client(server);
  guest = client(server);
  await admin.json('POST', '/api/setup', { name: 'Finn', password: PASSWORD });
  await admin.json('POST', '/api/auth/login', {
    name: 'Finn',
    password: PASSWORD,
  });
  await admin.json('POST', '/api/admin/users', {
    name: 'Kim',
    password: PASSWORD,
  });
  await viewer.json('POST', '/api/auth/login', {
    name: 'Kim',
    password: PASSWORD,
  });
  viewerId = server.ctx.store.users.getByName('Kim')?.id ?? '';
  data = await seed(server);
});
afterAll(async () => {
  await server.close();
  sink.close();
});

const newKey = (scope: 'read' | 'full') =>
  admin.json<ApiKeyCreated>('POST', '/api/admin/api-keys', {
    name: `Werkzeug ${scope}`,
    scope,
  });
const bearer = (
  token: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: object,
) => guest.call(method, url, body, { authorization: `Bearer ${token}` });

describe('API-Schlüssel', () => {
  it('lässt nur die Verwaltung an Schlüssel und Webhooks', async () => {
    for (const url of ['/api/admin/api-keys', '/api/admin/webhooks']) {
      for (const method of ['GET', 'POST'] as const) {
        expect((await guest.call(method, url)).statusCode, url).toBe(401);
        expect((await viewer.call(method, url)).statusCode, url).toBe(403);
      }
    }
  });

  it('speichert nur den Hash und zeigt den Schlüssel einmal', async () => {
    const { token, id } = await newKey('read');
    expect(token).toMatch(/^sv_[\w-]{43}$/);
    const row = server.ctx.store.apiKeys.list().find((key) => key.id === id);
    expect(row?.token_hash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(JSON.stringify(row)).not.toContain(token);
    const listed = await admin.call('GET', '/api/admin/api-keys');
    expect(listed.body).not.toContain(token);
    expect(listed.body).not.toContain(row?.token_hash);
  });

  it('liest nur mit Leserecht und schreibt mit vollem', async () => {
    const read = (await newKey('read')).token;
    const full = (await newKey('full')).token;
    expect((await bearer(read, 'GET', '/api/admin/status')).statusCode).toBe(
      200,
    );
    expect((await bearer(read, 'POST', '/api/admin/scan')).statusCode).toBe(
      403,
    );
    expect((await bearer(full, 'POST', '/api/admin/scan')).statusCode).toBe(
      200,
    );
    expect((await bearer(`${read}x`, 'GET', '/api/home')).statusCode).toBe(401);
    // Nicht als Cookie.
    const cookie = await guest.call('GET', '/api/home', undefined, {
      cookie: `sonovavi_session=${full}`,
    });
    expect(cookie.statusCode).toBe(401);
  });

  it('erlaubt nie Schlüssel, Rücksicherung oder Konten', async () => {
    const { token } = await newKey('full');
    const backup = await server.ctx.backups.create('manual');
    const denied = [
      ['GET', '/api/admin/api-keys'],
      ['POST', '/api/admin/api-keys'],
      ['POST', '/API/Admin/Api-Keys'],
      ['GET', '/api/admin/webhooks'],
      ['GET', `/api/admin/backups/${backup.name}`],
      ['POST', `/api/admin/backups/${backup.name}/restore`],
      ['PUT', '/api/admin/backups/upload'],
      ['DELETE', '/api/admin/restore'],
      ['POST', '/api/admin/users'],
      ['PATCH', `/api/admin/users/${viewerId}`],
      ['PATCH', '/api/me'],
      ['POST', '/api/auth/switch'],
      ['POST', '/api/quickconnect'],
      ['POST', '/QuickConnect/Authorize'],
    ] as const;
    for (const [method, url] of denied) {
      expect((await bearer(token, method, url)).statusCode, url).toBe(403);
    }
    expect(await server.ctx.backups.pending()).toBeNull();
  });

  it('gilt in der Jellyfin-Schnittstelle mit denselben Grenzen', async () => {
    const { token } = await newKey('read');
    const headers = { 'x-emby-token': token };
    const me = await guest.call('GET', '/Users/Me', undefined, headers);
    expect(me.statusCode).toBe(200);
    expect((await bearer(token, 'GET', '/Users/Me')).statusCode).toBe(200);
    const write = await guest.call('POST', '/Library/Refresh', {}, headers);
    expect(write.statusCode).toBe(403);
  });

  it('gilt nach dem Widerruf nicht mehr', async () => {
    const { token, id } = await newKey('full');
    await admin.json('DELETE', `/api/admin/api-keys/${id}`);
    expect((await bearer(token, 'GET', '/api/home')).statusCode).toBe(401);
  });
});

describe('Webhooks', () => {
  const create = (secret?: string) =>
    admin.json<ApiWebhook>('POST', '/api/admin/webhooks', {
      name: 'Heimnetz',
      url: sinkUrl,
      events: ['item.added'],
      enabled: true,
      secret,
    });

  it('signiert den Inhalt und verrät das Geheimnis nicht', async () => {
    expect(signature('s', 'b')).toBe(
      `sha256=${createHmac('sha256', 's').update('b').digest('hex')}`,
    );
    const hook = await create('ganz-geheim');
    expect(hook.hasSecret).toBe(true);
    const list = await admin.call('GET', '/api/admin/webhooks');
    expect(list.body).not.toContain('ganz-geheim');

    received.length = 0;
    const result = await admin.json<WebhookResult>(
      'POST',
      `/api/admin/webhooks/${hook.id}/test`,
    );
    expect(result).toEqual({ ok: true, message: 'HTTP 200' });
    const [call] = received;
    expect(call?.headers['x-sonovavi-signature']).toBe(
      signature('ganz-geheim', call?.body ?? ''),
    );

    received.length = 0;
    const ids = data.episodes.map((episode) => episode.item.id);
    server.ctx.webhooks.emit('item.added', addedData(server.ctx.store, ids));
    await server.ctx.webhooks.idle();
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0]?.body ?? '')).toMatchObject({
      event: 'item.added',
      total: 2,
      items: [{ seriesTitle: 'Hafenkante', season: 1, episode: 1 }, {}],
    });
    expect(received[0]?.body).not.toContain(server.root);
    await admin.json('DELETE', `/api/admin/webhooks/${hook.id}`);
  });

  it('versucht es begrenzt oft', async () => {
    const hook = await create();
    const service = createWebhooks(
      {
        store: server.ctx.store,
        log: server.app.log,
        server: { id: 'x', name: 'x' },
      },
      { retryMs: [1, 1] },
    );
    received.length = 0;
    status = 500;
    service.emit('item.added', {});
    await service.idle();
    expect(received).toHaveLength(3);
    expect(server.ctx.store.webhooks.get(hook.id)?.lastOk).toBe(false);
    // Eine Absage wiederholt sich nicht.
    received.length = 0;
    status = 404;
    service.emit('item.added', {});
    await service.idle();
    expect(received).toHaveLength(1);
    status = 200;
    await admin.json('DELETE', `/api/admin/webhooks/${hook.id}`);
  });

  it('nimmt nur http und https', async () => {
    const response = await admin.call('POST', '/api/admin/webhooks', {
      name: 'Nein',
      url: 'file:///etc/passwd',
      events: ['item.added'],
      enabled: true,
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('Hinweise auf neue Folgen', () => {
  const add = () => {
    const ids = data.episodes.map((episode) => episode.item.id);
    return server.ctx.store.notices.addEpisodes(ids);
  };
  const mine = () => viewer.json<ApiNotices>('GET', '/api/notices');

  it('meldet nur, was jemand verfolgt und sehen darf', async () => {
    expect(add()).toEqual([]);
    await viewer.json('PUT', `/api/items/${data.series.id}/favorite`, {
      favorite: true,
    });
    expect(add()).toEqual([viewerId]);
    expect(await mine()).toMatchObject({
      unread: 1,
      items: [{ series: { id: data.series.id }, unread: true }],
    });

    server.ctx.store.users.update(viewerId, { max_age: 12 });
    expect(await mine()).toEqual({ unread: 0, items: [] });
    server.ctx.store.users.update(viewerId, {
      max_age: null,
      library_ids: JSON.stringify([data.films.id]),
    });
    expect(await mine()).toEqual({ unread: 0, items: [] });
    server.ctx.store.users.update(viewerId, { library_ids: null });
  });

  it('lässt sich lesen und wegräumen, je Konto', async () => {
    await viewer.json('POST', '/api/notices/read');
    expect((await mine()).unread).toBe(0);
    await admin.json('DELETE', '/api/notices');
    expect((await mine()).items).toHaveLength(1);
    await viewer.json('DELETE', `/api/notices/${data.series.id}`);
    expect((await mine()).items).toHaveLength(0);
    expect((await guest.call('GET', '/api/notices')).statusCode).toBe(401);
  });
});

describe('Ereignisse', () => {
  it('meldet Wiedergabe und gescheiterte Sicherung ohne Pfade', async () => {
    const hook = await admin.json<ApiWebhook>('POST', '/api/admin/webhooks', {
      name: 'Alles',
      url: sinkUrl,
      events: ['playback.start', 'playback.stop', 'backup.failed'],
      enabled: true,
    });
    received.length = 0;
    const [movie] = data.movies;
    const ticket = await viewer.json<{ sessionId: string }>(
      'POST',
      `/api/play/${movie?.item.id ?? ''}`,
      { capabilities: { h264: true, aac: true } },
    );
    const base = `/api/play/session/${ticket.sessionId}`;
    await viewer.json('POST', `${base}/progress`, { positionMs: 0 });
    await viewer.json('POST', `${base}/progress`, { positionMs: 500 });
    await viewer.json('POST', `${base}/stop`, { positionMs: 900 });

    const real = server.ctx.store.backup;
    server.ctx.store.backup = () =>
      Promise.reject(
        Object.assign(new Error(`voll: ${server.root}`), { code: 'ENOSPC' }),
      );
    await expect(server.ctx.backups.create('manual')).rejects.toThrow('voll');
    server.ctx.store.backup = real;

    await server.ctx.webhooks.idle();
    expect(received.map((call) => call.headers['x-sonovavi-event'])).toEqual([
      'playback.start',
      'playback.stop',
      'backup.failed',
    ]);
    const all = received.map((call) => call.body).join('');
    expect(all).not.toContain(server.root);
    expect(JSON.parse(received[2]?.body ?? '')).toMatchObject({
      reason: 'ENOSPC',
    });
    await admin.json('DELETE', `/api/admin/webhooks/${hook.id}`);
  });
});
