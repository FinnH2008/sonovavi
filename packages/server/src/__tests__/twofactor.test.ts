import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, stepAt, totpStep } from '../totp.js';
import { client, testServer, type TestServer } from './api-helpers.js';

/** RFC 6238, Anhang B (SHA-1); die sechs Stellen sind das Ende der acht. */
const RFC_KEY = Buffer.from('12345678901234567890');
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP', () => {
  it('trifft die Testwerte aus RFC 6238', () => {
    for (const [seconds, code] of RFC_VECTORS) {
      const step = stepAt(seconds * 1000);
      expect(hotp(RFC_KEY, step, 8)).toBe(code);
      expect(
        totpStep(base32Encode(RFC_KEY), code.slice(2), seconds * 1000),
      ).toBe(step);
    }
  });

  it('kodiert Base32 nach RFC 4648', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb oi======').toString()).toBe('foobar');
  });

  it('erlaubt nur ein Fenster Abweichung', () => {
    const secret = base32Encode(RFC_KEY);
    const now = 1_000_000_000_000;
    const at = (offset: number) => hotp(RFC_KEY, stepAt(now) + offset);
    expect(totpStep(secret, at(-1), now)).toBe(stepAt(now) - 1);
    expect(totpStep(secret, at(1), now)).toBe(stepAt(now) + 1);
    expect(totpStep(secret, at(-2), now)).toBeUndefined();
    expect(totpStep(secret, at(2), now)).toBeUndefined();
  });
});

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

const PASSWORD = 'auch geheim';
const APP = {
  authorization:
    'MediaBrowser Client="App", Device="TV", DeviceId="tv-1", Version="1"',
};

/** Konto mit eingeschaltetem zweiten Faktor. */
async function protectedAccount(name: string) {
  const { id } = await admin.json<{ id: string }>('POST', '/api/admin/users', {
    name,
    password: PASSWORD,
    pin: '1234',
  });
  const web = client(server);
  const login = { name, password: PASSWORD };
  await web.json('POST', '/api/auth/login', login);
  const { secret } = await web.json<{ secret: string }>(
    'POST',
    '/api/me/totp/setup',
    { password: PASSWORD },
  );
  // Jedes Fenster gilt nur einmal, also nacheinander: davor, jetzt, danach.
  const code = (offset = 0) =>
    hotp(base32Decode(secret), stepAt(Date.now()) + offset);
  const { recoveryCodes } = await web.json<{ recoveryCodes: string[] }>(
    'POST',
    '/api/me/totp/enable',
    { code: code(-1) },
  );
  return { id, web, login, code, recoveryCodes, secret };
}

describe('Zwei-Faktor-Anmeldung', () => {
  it('ändert ohne Einschalten nichts und speichert Codes nur als Hash', async () => {
    const other = client(server);
    await other.json('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'sehr geheim',
    });
    const a = await protectedAccount('Anna');
    expect(a.recoveryCodes).toHaveLength(10);
    const stored = server.ctx.store.totp.recoveryLeft(a.id);
    expect(stored).toBe(10);
    expect(
      server.ctx.store.totp.useRecoveryCode(a.id, String(a.recoveryCodes[0])),
    ).toBe(false);
  });

  it('meldet beim Einschalten andere Sitzungen ab', async () => {
    const { id } = await admin.json<{ id: string }>(
      'POST',
      '/api/admin/users',
      {
        name: 'Berta',
        password: PASSWORD,
      },
    );
    const login = { name: 'Berta', password: PASSWORD };
    const old = client(server);
    await old.json('POST', '/api/auth/login', login);
    const web = client(server);
    await web.json('POST', '/api/auth/login', login);
    const { secret } = await web.json<{ secret: string }>(
      'POST',
      '/api/me/totp/setup',
      { password: PASSWORD },
    );
    // Vor dem Bestätigen bleibt die Anmeldung wie bisher.
    expect(
      (await client(server).call('POST', '/api/auth/login', login)).statusCode,
    ).toBe(200);
    await web.json('POST', '/api/me/totp/enable', {
      code: hotp(base32Decode(secret), stepAt(Date.now())),
    });
    expect((await old.call('GET', '/api/me')).statusCode).toBe(401);
    expect((await web.call('GET', '/api/me')).statusCode).toBe(200);
    expect(server.ctx.store.users.listSessions(id)).toHaveLength(1);
  });

  it('verlangt den Code beim Anmelden und nimmt keinen zweimal', async () => {
    const a = await protectedAccount('Clara');
    const attempt = (code?: string, password = PASSWORD) =>
      client(server).call('POST', '/api/auth/login', {
        name: 'Clara',
        password,
        ...(code && { code }),
      });
    const missing = await attempt();
    expect(missing.statusCode).toBe(401);
    expect(missing.json()).toMatchObject({ error: { code: 'totp_required' } });
    expect(missing.cookies.map((c) => c.name)).not.toContain(
      'sonovavi_session',
    );
    // Ohne richtiges Passwort verrät der Server nichts über den Faktor.
    expect((await attempt(a.code(), 'falsch')).json()).toMatchObject({
      error: { code: 'auth' },
    });
    const now = a.code();
    expect((await attempt(now)).statusCode).toBe(200);
    expect((await attempt(now)).statusCode).toBe(401);
    // Auch das schon beim Einschalten benutzte Fenster ist verbraucht.
    expect((await attempt(a.code(-1))).statusCode).toBe(401);

    const recovery = String(a.recoveryCodes[3])
      .toLowerCase()
      .replaceAll('-', ' ');
    expect((await attempt(recovery)).statusCode).toBe(200);
    expect((await attempt(recovery)).statusCode).toBe(401);
    expect(server.ctx.store.totp.recoveryLeft(a.id)).toBe(9);
  });

  it('gilt auch beim Profilwechsel mit PIN, Passwort oder ohne beides', async () => {
    const a = await protectedAccount('Dora');
    const kiosk = client(server);
    await kiosk.json('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'sehr geheim',
    });
    const change = (body: object) =>
      kiosk.call('POST', '/api/auth/switch', { userId: a.id, ...body });
    for (const body of [{ pin: '1234' }, { password: PASSWORD }]) {
      expect((await change(body)).json()).toMatchObject({
        error: { code: 'totp_required' },
      });
    }
    // Entfernt die Verwaltung PIN und Passwort, bleibt der zweite Faktor.
    server.ctx.store.users.update(a.id, {
      password_hash: null,
      pin_hash: null,
    });
    expect((await change({})).statusCode).toBe(401);
    const plain = await client(server).call('POST', '/api/auth/login', {
      name: 'Dora',
      password: '',
    });
    expect(plain.json()).toMatchObject({ error: { code: 'totp_required' } });
    expect((await change({ code: a.code() })).statusCode).toBe(200);
  });

  it('sperrt das Raten je Konto, auch von wechselnden Adressen', async () => {
    const a = await protectedAccount('Emil');
    const guess = (ip: string, code: string) =>
      server.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: ip,
        payload: { ...a.login, code },
      });
    for (let i = 0; i < 8; i += 1) {
      expect((await guess(`10.0.0.${String(i)}`, 'AAAA')).statusCode).toBe(401);
    }
    expect((await guess('10.0.1.1', a.code())).statusCode).toBe(429);
  });

  it('lehnt Jellyfin-Anmeldung mit Passwort ab und verlangt Quick Connect mit Code', async () => {
    const a = await protectedAccount('Frieda');
    const byName = await server.app.inject({
      method: 'POST',
      url: '/Users/AuthenticateByName',
      headers: APP,
      payload: { Username: 'Frieda', Pw: PASSWORD },
    });
    expect(byName.statusCode).toBe(401);
    expect(byName.body).toContain('Quick Connect');
    const appended = await server.app.inject({
      method: 'POST',
      url: '/Users/AuthenticateByName',
      headers: APP,
      payload: { Username: 'Frieda', Pw: PASSWORD + a.code() },
    });
    expect(appended.statusCode).toBe(401);

    const request = (
      await server.app.inject({
        method: 'POST',
        url: '/QuickConnect/Initiate',
        headers: APP,
      })
    ).json<{ Code: string; Secret: string }>();
    const approve = (totp?: string) =>
      a.web.call('POST', '/api/quickconnect', {
        code: request.Code,
        ...(totp && { totp }),
      });
    expect((await approve()).json()).toMatchObject({
      error: { code: 'totp_required' },
    });
    expect((await approve('AAAA')).statusCode).toBe(401);
    const redeem = () =>
      server.app.inject({
        method: 'POST',
        url: '/Users/AuthenticateWithQuickConnect',
        headers: APP,
        payload: { Secret: request.Secret },
      });
    expect((await redeem()).statusCode).toBe(401);
    expect((await approve(a.code())).statusCode).toBe(200);
    const token = (await redeem()).json<{ AccessToken: string }>().AccessToken;
    expect(token).toBeTruthy();

    // Die Jellyfin-Bestätigung fragt keinen Code und ist deshalb zu.
    const second = (
      await server.app.inject({
        method: 'POST',
        url: '/QuickConnect/Initiate',
        headers: APP,
      })
    ).json<{ Code: string }>();
    const own = await server.app.inject({
      method: 'POST',
      url: `/QuickConnect/Authorize?code=${second.Code}`,
      headers: { 'x-emby-token': token },
    });
    expect(own.statusCode).toBe(403);
  });

  it('lässt die Verwaltung nicht über Jellyfin im Namen geschützter Konten bestätigen', async () => {
    const a = await protectedAccount('Gerd');
    const signed = (
      await server.app.inject({
        method: 'POST',
        url: '/Users/AuthenticateByName',
        headers: APP,
        payload: { Username: 'Chefin', Pw: 'sehr geheim' },
      })
    ).json<{ AccessToken: string }>();
    const request = (
      await server.app.inject({
        method: 'POST',
        url: '/QuickConnect/Initiate',
        headers: APP,
      })
    ).json<{ Code: string }>();
    const response = await server.app.inject({
      method: 'POST',
      url: `/QuickConnect/Authorize?code=${request.Code}&userId=${a.id}`,
      headers: { 'x-emby-token': signed.AccessToken },
    });
    expect(response.statusCode).toBe(403);
  });

  it('schaltet nur mit Passwort und Code ab', async () => {
    const a = await protectedAccount('Hanna');
    const off = (body: object) =>
      a.web.call('POST', '/api/me/totp/disable', body);
    expect((await off({ password: PASSWORD })).statusCode).toBe(401);
    expect((await off({ password: 'falsch', code: a.code() })).statusCode).toBe(
      401,
    );
    const again = await a.web.call('POST', '/api/me/totp/setup', {
      password: PASSWORD,
    });
    expect(again.statusCode).toBe(409);
    expect((await off({ password: PASSWORD, code: a.code() })).statusCode).toBe(
      200,
    );
    await client(server).json('POST', '/api/auth/login', a.login);
  });

  it('lässt die Verwaltung zurücksetzen, aber weder sich selbst noch andere Konten es tun', async () => {
    const a = await protectedAccount('Ida');
    const url = `/api/admin/users/${a.id}/totp`;
    expect((await a.web.call('DELETE', url)).statusCode).toBe(403);
    const me = await admin.json<{ id: string }>('GET', '/api/me');
    expect(
      (await admin.call('DELETE', `/api/admin/users/${me.id}/totp`)).statusCode,
    ).toBe(400);
    const list = await admin.json<{ id: string; totpEnabled: boolean }[]>(
      'GET',
      '/api/admin/users',
    );
    expect(list.find((user) => user.id === a.id)?.totpEnabled).toBe(true);
    await admin.json('DELETE', url);
    expect((await a.web.call('GET', '/api/me')).statusCode).toBe(401);
    await client(server).json('POST', '/api/auth/login', a.login);
  });
});
