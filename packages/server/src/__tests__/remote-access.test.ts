import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccessReport, ApiUser } from '@sonovavi/core';
import { bitrateLimit, type UserRow } from '@sonovavi/db';
import { isHomeAddress, isRemoteClient, clientAddress } from '../network.js';
import { jellyfinServer, PASSWORD } from './jellyfin-helpers.js';
import type { JellyfinServer } from './jellyfin-helpers.js';

const AWAY = '203.0.113.7';
const HOME = '192.168.1.20';

describe('Adressen', () => {
  it('erkennt das Heimnetz', () => {
    for (const ip of [
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      HOME,
      '127.0.0.1',
      '169.254.3.4',
      '100.64.0.1',
      '100.127.255.254',
      '::1',
      '::ffff:192.168.1.2',
      'fd7a:115c:a1e0::1',
      'fe80::1%eth0',
    ]) {
      expect(isHomeAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      AWAY,
      '172.32.0.1',
      '100.128.0.1',
      '::ffff:8.8.8.8',
      '2001:db8::1',
      'unknown',
      '',
    ]) {
      expect(isHomeAddress(ip), ip).toBe(false);
    }
  });

  it('lässt sich mit Proxy-Köpfen nicht nach Hause reden', () => {
    expect(isRemoteClient(AWAY, { 'x-forwarded-for': HOME })).toBe(true);
    expect(isRemoteClient(HOME, { 'x-forwarded-for': AWAY })).toBe(true);
    expect(isRemoteClient(HOME, { 'x-forwarded-for': `${HOME}:5000` })).toBe(
      false,
    );
    expect(clientAddress(AWAY, { 'x-forwarded-for': HOME }, true)).toBe(AWAY);
    expect(
      clientAddress(
        '127.0.0.1',
        { 'x-forwarded-for': `1.1.1.1, ${AWAY}` },
        true,
      ),
    ).toBe(AWAY);
  });
});

describe('Bitratengrenze', () => {
  const user = (max: number | null, remote: number | null, admin = 0) =>
    ({ is_admin: admin, max_bitrate: max, remote_bitrate: remote }) as UserRow;

  it('nimmt unterwegs die kleinere', () => {
    expect(bitrateLimit(user(null, 2e6))).toBeUndefined();
    expect(bitrateLimit(user(null, 2e6), true)).toBe(2e6);
    expect(bitrateLimit(user(8e6, 2e6), true)).toBe(2e6);
    expect(bitrateLimit(user(1e6, 2e6), true)).toBe(1e6);
    expect(bitrateLimit(user(1e6, 2e6, 1), true)).toBeUndefined();
  });
});

describe.each([false, true])('Zugriff, TRUST_PROXY=%s', (trust) => {
  let server: JellyfinServer;
  let kidToken: string;

  beforeAll(async () => {
    server = await jellyfinServer({ TRUST_PROXY: String(trust) });
    // Vorab, denn später sperrt der Test mit den Fehlversuchen das Anmelden.
    kidToken = await server.login('Kind');
  }, 120_000);
  afterAll(() => server.close());

  /** Anfrage von einer Adresse, wahlweise mit erfundenem oder echtem Proxy. */
  const from = (
    remoteAddress: string,
    url: string,
    options: { token?: string; forwarded?: string; body?: object } = {},
  ) =>
    server.app.inject({
      method: options.body ? 'POST' : 'GET',
      url,
      remoteAddress,
      headers: {
        ...(options.token && { 'x-emby-token': options.token }),
        ...(options.forwarded && { 'x-forwarded-for': options.forwarded }),
      },
      ...(options.body && { payload: options.body }),
    });
  const login = (
    address: string,
    name: string,
    password = PASSWORD,
    forwarded?: string,
  ) =>
    from(address, '/Users/AuthenticateByName', {
      body: { Username: name, Pw: password },
      ...(forwarded && { forwarded }),
    });
  const barKind = (allowed: boolean) => {
    const kid = server.ctx.store.users.getByName('Kind');
    server.ctx.store.users.update(kid?.id ?? '', {
      remote_allowed: allowed ? 1 : 0,
    });
  };

  it('lässt standardmäßig jeden von überall hinein', async () => {
    expect((await login(AWAY, 'Kind')).statusCode).toBe(200);
  });

  it('sperrt ein Konto nur von unterwegs', async () => {
    const token = kidToken;
    barKind(false);
    const me = (address: string, forwarded?: string) =>
      from(address, '/Users/Me', { token, ...(forwarded && { forwarded }) });

    expect((await me(HOME)).statusCode).toBe(200);
    expect((await me(AWAY)).statusCode).toBe(403);
    expect((await me(AWAY, HOME)).statusCode).toBe(403);
    // Über den Proxy, auch wenn ihm der Server nicht glaubt.
    expect((await me('127.0.0.1', AWAY)).statusCode).toBe(403);
    expect((await me('127.0.0.1', `${HOME}, ${AWAY}`)).statusCode).toBe(403);
    expect((await login(AWAY, 'Kind')).statusCode).toBe(403);
    expect((await login(HOME, 'Kind')).statusCode).toBe(200);
    const web = await from(AWAY, '/api/auth/login', {
      body: { name: 'Kind', password: PASSWORD },
    });
    expect(web.statusCode).toBe(403);
    const list = await from(AWAY, '/Users/Public');
    expect(list.body).not.toContain('"Kind"');
    // Verwaltende kommen immer hinein.
    const admin = server.ctx.store.users.getByName('Chefin');
    server.ctx.store.users.update(admin?.id ?? '', { remote_allowed: 0 });
    expect((await login(AWAY, 'Chefin')).statusCode).toBe(200);
    barKind(true);
  });

  it('zählt Fehlversuche je echter Adresse', async () => {
    // Direkt aus dem Internet: Erfundene Köpfe ändern den Zähler nicht.
    let last = 0;
    for (let i = 0; i < 10; i += 1) {
      const response = await login(
        '198.51.100.9',
        'Chefin',
        'falsch',
        `198.51.100.${String(100 + i)}`,
      );
      last = response.statusCode;
    }
    expect(last).toBe(429);
    // Über den Proxy: Vorangestellte Einträge ändern ihn auch nicht.
    for (let i = 0; i < 10; i += 1) {
      const response = await login(
        '127.0.0.1',
        'Kind',
        'falsch',
        `198.51.100.${String(100 + i)}, 198.51.100.50`,
      );
      last = response.statusCode;
    }
    expect(last).toBe(429);
    // Ein anderer Client hinter demselben Proxy ist nur dann frei, wenn der
    // Server dem Proxy glaubt.
    const other = await login('127.0.0.1', 'Kind', PASSWORD, '198.51.100.51');
    expect(other.statusCode).toBe(trust ? 200 : 429);
  });

  it('zeigt der Verwaltung, wie die Anfrage ankommt', async () => {
    const token = await server.login('Chefin');
    const response = await server.app.inject({
      url: '/api/admin/access',
      remoteAddress: '127.0.0.1',
      headers: {
        authorization: `Bearer ${token}`,
        cookie: `sonovavi_session=${token}`,
        'x-forwarded-for': AWAY,
        'x-forwarded-proto': 'https',
      },
    });
    const report = response.json<AccessReport>();
    expect(report.remote).toBe(true);
    expect(report.address).toBe(trust ? AWAY : '127.0.0.1');
    expect(report.protocol).toBe(trust ? 'https' : 'http');
    expect(report.warnings.map((w) => w.title)).toEqual(
      trust ? [] : expect.arrayContaining(['Proxy ohne TRUST_PROXY']),
    );
  });

  it('speichert Recht und Grenze am Konto', async () => {
    const token = await server.login('Chefin');
    const kid = server.ctx.store.users.getByName('Kind');
    const response = await server.app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${kid?.id ?? ''}`,
      headers: { cookie: `sonovavi_session=${token}` },
      payload: { remoteAllowed: false, remoteBitrate: 2_000_000 },
    });
    expect(response.json<ApiUser>()).toMatchObject({
      remoteAllowed: false,
      remoteBitrate: 2_000_000,
    });
    barKind(true);
  });

  it('wendet die Grenze unterwegs auf die Datei an', async () => {
    const kid = server.ctx.store.users.getByName('Kind');
    server.ctx.store.users.update(kid?.id ?? '', { remote_bitrate: 1000 });
    const token = kidToken;
    const url = `/Videos/${server.ids.kidsFilm.id}/stream?static=true`;
    expect((await from(HOME, url, { token })).statusCode).toBe(200);
    expect((await from(AWAY, url, { token })).statusCode).toBe(403);
    server.ctx.store.users.update(kid?.id ?? '', { remote_bitrate: null });
  });

  it('gibt eine Freigabe ohne Anmeldung nicht an andere hinter dem Proxy', async () => {
    const token = kidToken;
    const url = `/Videos/${server.ids.kidsFilm.id}/stream?static=true`;
    const info = await from(
      '127.0.0.1',
      `/Items/${server.ids.kidsFilm.id}/PlaybackInfo`,
      {
        token,
        forwarded: AWAY,
      },
    );
    expect(info.statusCode).toBe(200);
    const same = await from('127.0.0.1', url, { forwarded: AWAY });
    expect(same.statusCode).toBe(200);
    const other = await from('127.0.0.1', url, { forwarded: '198.51.100.77' });
    expect(other.statusCode).toBe(401);
  });
});
