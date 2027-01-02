import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let admin: ReturnType<typeof client>;
beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'sehr geheim',
  });
});
afterAll(() => server.close());

const idOf = (name: string) => server.ctx.store.users.getByName(name)?.id ?? '';
const invite = (rights: object = {}, extra: object = {}) =>
  admin.json<{ id: string; token: string }>('POST', '/api/admin/invites', {
    rights,
    ...extra,
  });
const accept = (token: string, name: string, extra: object = {}) =>
  client(server).call('POST', '/api/invite/accept', {
    token,
    name,
    password: 'neues Passwort',
    ...extra,
  });

describe('Einladungen', () => {
  it('legt einmal ein Konto mit den vorgegebenen Rechten an', async () => {
    const { token } = await invite({
      maxAge: 12,
      libraryIds: [],
      canDownload: false,
    });
    expect(JSON.stringify(server.ctx.store.invites.list())).not.toContain(
      token,
    );
    await client(server).json('POST', '/api/invite/check', { token });

    const web = client(server);
    const user = await web.json('POST', '/api/invite/accept', {
      token,
      name: 'Neu',
      password: 'neues Passwort',
    });
    expect(user).toMatchObject({
      name: 'Neu',
      isAdmin: false,
      maxAge: 12,
      libraryIds: [],
      canDownload: false,
    });
    await web.json('GET', '/api/me');
    expect((await accept(token, 'Zweite')).statusCode).toBe(404);
    expect(server.ctx.store.users.getByName('Zweite')).toBeUndefined();
  });

  it('macht nie zur Verwaltung', async () => {
    for (const rights of [{ isAdmin: true }, { is_admin: 1 }, { name: 'x' }]) {
      const response = await admin.call('POST', '/api/admin/invites', {
        rights,
      });
      expect(response.statusCode).toBe(400);
    }
    const { token } = await invite();
    const response = await accept(token, 'Schlau', {
      isAdmin: true,
      is_admin: 1,
      rights: { isAdmin: true },
    });
    expect(response.json()).toMatchObject({ isAdmin: false });
  });

  it('bleibt bei vergebenem Namen oder kurzem Passwort offen', async () => {
    const { token } = await invite();
    expect((await accept(token, 'chefin')).statusCode).toBe(409);
    expect((await accept(token, 'Kurz', { password: 'kurz' })).statusCode).toBe(
      400,
    );
    expect((await accept(token, 'Frei')).statusCode).toBe(200);
  });

  it('legt auch bei gleichzeitigem Einlösen nur ein Konto an', async () => {
    const { token } = await invite();
    const results = await Promise.all([
      accept(token, 'Erste'),
      accept(token, 'Andere'),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 404]);
  });

  it('verfällt, lässt sich zurückziehen und gilt nur von Verwaltenden', async () => {
    const old = await invite();
    const now = Date.now();
    server.ctx.store.invites.create({
      id: 'f'.repeat(32),
      token_hash: 'abc',
      created_by: idOf('Chefin'),
      rights: '{}',
      created_at: now - 1000,
      expires_at: now - 1,
    });
    expect(server.ctx.store.invites.findOpen('abc')).toBeUndefined();
    await admin.json('DELETE', `/api/admin/invites/${old.id}`);
    expect((await accept(old.token, 'Spät')).statusCode).toBe(404);

    await admin.json('POST', '/api/admin/users', {
      name: 'Vize',
      password: 'vize geheim',
      isAdmin: true,
    });
    const vize = client(server);
    await vize.json('POST', '/api/auth/login', {
      name: 'Vize',
      password: 'vize geheim',
    });
    const theirs = await vize.json<{ token: string }>(
      'POST',
      '/api/admin/invites',
      {},
    );
    server.ctx.store.users.update(idOf('Vize'), { is_admin: 0 });
    expect((await accept(theirs.token, 'Geschenk')).statusCode).toBe(404);
    expect((await vize.call('GET', '/api/admin/invites')).statusCode).toBe(403);
  });

  it('gilt ohne Fernzugriff nicht von unterwegs und bremst Raten', async () => {
    const { token } = await invite({ remoteAllowed: false });
    const from = (ip: string, body: object) =>
      server.app.inject({
        method: 'POST',
        url: '/api/invite/accept',
        remoteAddress: ip,
        payload: { name: 'Fern', password: 'neues Passwort', ...body },
      });
    expect((await from('203.0.113.5', { token })).statusCode).toBe(403);
    for (let i = 0; i < 25; i += 1) {
      await from('203.0.113.9', { token: `falsch-${String(i)}` });
    }
    expect((await from('203.0.113.9', { token })).statusCode).toBe(429);
    expect((await accept(token, 'Daheim')).statusCode).toBe(200);
  });

  it('lässt keinen API-Schlüssel einladen', async () => {
    const { token } = await admin.json<{ token: string }>(
      'POST',
      '/api/admin/api-keys',
      { name: 'Skript', scope: 'full' },
    );
    const response = await client(server).call(
      'POST',
      '/api/admin/invites',
      {},
      { authorization: `Bearer ${token}` },
    );
    expect(response.statusCode).toBe(403);
  });
});
