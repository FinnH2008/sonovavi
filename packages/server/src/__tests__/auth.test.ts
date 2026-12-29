import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashSecret, verifySecret } from '../auth.js';
import { client, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
beforeAll(async () => {
  server = await testServer();
});
afterAll(() => server.close());

describe('Geheimnisse', () => {
  it('speichert gesalzen und prüft', async () => {
    const hash = await hashSecret('geheim');
    expect(hash).toMatch(/^\$scrypt\$ln=15,r=8,p=1\$/);
    expect(await hashSecret('geheim')).not.toBe(hash);
    expect(await verifySecret('geheim', hash)).toBe(true);
    expect(await verifySecret('falsch', hash)).toBe(false);
    expect(await verifySecret('geheim', 'kaputt')).toBe(false);
  });
});

describe('Anmeldung', () => {
  it('richtet ein, meldet ab und wieder an', async () => {
    const web = client(server);
    expect((await web.call('GET', '/api/me')).statusCode).toBe(401);
    const folders = await web.json<{ folders: { path: string }[] }>(
      'GET',
      '/api/setup/folders',
    );
    expect(folders.folders.length).toBeGreaterThan(0);
    const outside = await web.call('GET', '/api/setup/folders?path=/etc');
    expect(outside.statusCode).toBe(403);

    const setup = await web.call('POST', '/api/setup', {
      name: 'Chefin',
      password: 'sehr geheim',
      libraries: [
        { name: 'Filme', kind: 'movies', paths: [`${server.media}/filme`] },
      ],
      keys: { tmdb: 'abc' },
    });
    expect(setup.statusCode).toBe(200);
    const cookie = setup.cookies.find((c) => c.name === 'sonovavi_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    expect(cookie?.secure).toBeUndefined();
    expect((await web.call('GET', '/api/me')).statusCode).toBe(200);
    expect((await web.call('GET', '/api/setup/folders')).statusCode).toBe(403);
    expect(
      (await web.call('POST', '/api/setup', { name: 'Zwei' })).statusCode,
    ).toBe(409);

    await web.json('POST', '/api/auth/logout');
    expect((await web.call('GET', '/api/me')).statusCode).toBe(401);
    await web.json('POST', '/api/auth/login', {
      name: 'chefin',
      password: 'sehr geheim',
    });
  });

  it('antwortet bei unbekanntem Konto gleich und sperrt nach acht Versuchen', async () => {
    const web = client(server);
    const attempt = (name: string) =>
      web.call('POST', '/api/auth/login', { name, password: 'falsch' });
    const known = await attempt('Chefin');
    const unknown = await attempt('Niemand');
    expect(known.json()).toEqual(unknown.json());
    for (let i = 0; i < 7; i += 1) await attempt('Niemand');
    expect((await attempt('Niemand')).statusCode).toBe(429);
  });

  it('weist fremde Seiten ab', async () => {
    const web = client(server);
    const body = { name: 'Chefin', password: 'sehr geheim' };
    const foreign = await web.call('POST', '/api/auth/login', body, {
      origin: 'https://boese.example',
      host: 'heim:8096',
    });
    expect(foreign.statusCode).toBe(403);
    const nullOrigin = await web.call('POST', '/EMBY/API/auth/login', body, {
      origin: 'null',
    });
    expect(nullOrigin.statusCode).toBe(403);
    const own = await web.call('POST', '/api/auth/login', body, {
      origin: 'http://heim:8096',
      host: 'heim:8096',
    });
    expect(own.statusCode).toBe(200);
  });

  it('wechselt Konten nur mit PIN, wenn eine gesetzt ist', async () => {
    const admin = client(server);
    await admin.json('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'sehr geheim',
    });
    const kid = await admin.json<{ id: string }>('POST', '/api/admin/users', {
      name: 'Mika',
      maxAge: 6,
    });
    const chef = await admin.json<{ id: string }>('GET', '/api/me');
    await admin.json('POST', '/api/auth/switch', { userId: kid.id });
    const me = await admin.json<{ name: string }>('GET', '/api/me');
    expect(me.name).toBe('Mika');
    expect((await admin.call('GET', '/api/admin/users')).statusCode).toBe(403);
    const back = await admin.call('POST', '/api/auth/switch', {
      userId: chef.id,
    });
    expect(back.statusCode).toBe(401);
    await admin.json('POST', '/api/auth/switch', {
      userId: chef.id,
      password: 'sehr geheim',
    });
  });

  it('schützt den letzten Admin', async () => {
    const admin = client(server);
    await admin.json('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'sehr geheim',
    });
    const me = await admin.json<{ id: string }>('GET', '/api/me');
    expect(
      (await admin.call('DELETE', `/api/admin/users/${me.id}`)).statusCode,
    ).toBe(403);
    const demote = await admin.call('PATCH', `/api/admin/users/${me.id}`, {
      isAdmin: false,
    });
    expect(demote.statusCode).toBe(403);
  });

  it('bestätigt ein Gerät per QuickConnect', async () => {
    const admin = client(server);
    await admin.json('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'sehr geheim',
    });
    const { quickConnect } = server.ctx.auth;
    const request = quickConnect.initiate({
      client: 'Swiftfin',
      deviceName: 'Apple TV',
      deviceId: 'atv',
      appVersion: '1',
    });
    const wrong = request.code === '000000' ? '000001' : '000000';
    expect(
      (await admin.call('POST', '/api/quickconnect', { code: wrong }))
        .statusCode,
    ).toBe(404);
    const found = await admin.json('POST', '/api/quickconnect', {
      code: request.code,
    });
    expect(found).toEqual({ client: 'Swiftfin', deviceName: 'Apple TV' });
    expect(quickConnect.redeem(request.secret)?.userId).toBeTruthy();
    expect(quickConnect.redeem(request.secret)).toBeUndefined();
  });

  it('legt Jellyfin-Token als 32 Hexziffern an und nur gehasht ab', () => {
    const user = server.ctx.store.users.getByName('Chefin');
    const { token, session } = server.ctx.auth.createSession({
      userId: user?.id ?? '',
      kind: 'jellyfin',
      client: 'x',
      deviceName: 'y',
      deviceId: 'z',
      appVersion: '1',
      ip: null,
    });
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(session.token_hash).not.toContain(token);
    expect(server.ctx.auth.resolve(token, null)?.user.name).toBe('Chefin');
  });
});
