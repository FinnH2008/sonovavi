import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const ADMIN = { name: 'Chefin', password: 'sehr geheim' };
let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;
const login = async (name: string, password: string) => {
  const web = client(server);
  const body = { name, password };
  const response = await web.call('POST', '/api/auth/login', body);
  return { web, status: response.statusCode };
};

beforeAll(async () => {
  server = await testServer();
  data = await seed(server);
  admin = client(server);
  const bare = await admin.call('POST', '/api/setup', { name: 'Chefin' });
  expect(bare.statusCode).toBe(400);
  await admin.json('POST', '/api/setup', ADMIN);
});
afterAll(() => server.close());

describe('Sicherheit', () => {
  it('verlangt für neue Passwörter acht Zeichen', async () => {
    for (const password of ['', 'kurz']) {
      const made = await admin.call('POST', '/api/admin/users', {
        name: 'Neu',
        password,
      });
      expect(made.statusCode).toBe(400);
      expect(made.body).toContain('mindestens 8 Zeichen');
      const own = await admin.call('PATCH', '/api/me', {
        currentPassword: ADMIN.password,
        password,
      });
      expect(own.statusCode).toBe(400);
    }
    // Bestehende kurze Passwörter gelten weiter.
    server.ctx.store.users.create({
      name: 'Alt',
      passwordHash: await server.ctx.auth.hashSecret('pw'),
    });
    expect((await login('Alt', 'pw')).status).toBe(200);
  });

  it('setzt und entfernt eine PIN nur mit dem bisherigen Passwort', async () => {
    for (const body of [{ pin: '1234' }, { pin: null }]) {
      expect((await admin.call('PATCH', '/api/me', body)).statusCode).toBe(401);
    }
    const withProof = { currentPassword: ADMIN.password };
    await admin.json('PATCH', '/api/me', { ...withProof, pin: '1234' });
    await admin.json('PATCH', '/api/me', { ...withProof, pin: null });
  });

  it('lässt Verwalter nie ohne Passwort zurück', async () => {
    const users = '/api/admin/users';
    const made = await admin.call('POST', users, {
      name: 'Zweite',
      isAdmin: true,
    });
    expect(made.body).toContain('brauchen ein Passwort');
    const me = await admin.json<{ id: string }>('GET', '/api/me');
    const kid = await admin.json<{ id: string }>('POST', users, {
      name: 'Kind',
      password: null,
    });
    for (const [method, url, body] of [
      ['PATCH', `${users}/${kid.id}`, { isAdmin: true }],
      ['PATCH', `${users}/${me.id}`, { password: null }],
      ['PATCH', '/api/me', { password: null, currentPassword: ADMIN.password }],
    ] as const) {
      const response = await admin.call(method, url, body);
      expect(response.statusCode, url).toBe(400);
    }
    await admin.json('PATCH', `${users}/${kid.id}`, {
      isAdmin: true,
      password: 'lang genug',
    });
    await admin.json('PATCH', `${users}/${kid.id}`, {
      isAdmin: false,
      password: null,
    });
  });

  it('lässt Konten mit PIN nicht ohne sie anmelden', async () => {
    await admin.json('POST', '/api/admin/users', {
      name: 'Papa',
      pin: '4711',
    });
    expect((await login('Papa', '')).status).toBe(401);
    expect((await login('Papa', '4711')).status).toBe(200);
  });

  it('prüft die Herkunft auch bei kodierten Pfaden', async () => {
    const response = await admin.call('POST', '/%61pi/auth/logout', undefined, {
      origin: 'http://fremd.example',
    });
    expect(response.statusCode).toBe(403);
  });

  it('bremst das Raten des bisherigen Passworts', async () => {
    await admin.json('POST', '/api/admin/users', {
      name: 'Rate',
      password: 'richtig genug',
    });
    const { web } = await login('Rate', 'richtig genug');
    const change = async (currentPassword: string) => {
      const body = { currentPassword, password: 'ganz neues' };
      return (await web.call('PATCH', '/api/me', body)).statusCode;
    };
    for (let i = 0; i < 8; i += 1) expect(await change('falsch')).toBe(401);
    expect(await change('richtig genug')).toBe(429);
  });

  it('verrät eingeschränkten Konten keine Menschen aus gesperrten Titeln', async () => {
    const { store, paths } = server.ctx;
    const train = data.movies[0];
    if (!train) throw new Error('Testdaten fehlen');
    const person = store.items
      .creditsOf(train.item.id)
      .find((credit) => credit.name === 'Ada Stern');
    if (!person) throw new Error('Testdaten fehlen');
    const image = path.join(paths.images, 'ada.jpg');
    await fs.mkdir(paths.images, { recursive: true });
    await fs.writeFile(image, 'bild');
    const id = person.person_id;
    store.items.patchPerson(id, {
      image_path: image,
      refreshed_at: Date.now(),
    });
    // Nur die Serienbibliothek: Dort spielt Ada Stern nirgends mit.
    await admin.json('POST', '/api/admin/users', {
      name: 'Gast',
      libraryIds: [data.shows.id],
    });
    const { web } = await login('Gast', '');
    for (const url of [
      `/api/people/${id}`,
      `/api/people/${id}/image`,
      `/api/connect?from=${id}&to=${id}`,
    ]) {
      expect((await web.call('GET', url)).statusCode, url).toBe(404);
      expect((await admin.call('GET', url)).statusCode, url).toBe(200);
    }
  });

  it('beendet sich auch, während jemand eine Datei lädt', async () => {
    const own = await testServer();
    const seeded = await seed(own);
    const web = client(own);
    await web.json('POST', '/api/setup', ADMIN);
    const file = seeded.movies[0]?.file;
    if (!file) throw new Error('Testdaten fehlen');
    await fs.truncate(file.path, 256 * 1024 * 1024);
    const signin = await web.call('POST', '/api/auth/login', ADMIN);
    const cookie = signin.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const address = await own.app.listen({ host: '127.0.0.1', port: 0 });
    const controller = new AbortController();
    const response = await fetch(`${address}/api/stream/${file.id}`, {
      headers: { cookie },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const closed = await Promise.race([
      own.app.close().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(resolve, 3000, false)),
    ]);
    controller.abort();
    await own.close();
    expect(closed).toBe(true);
  });
});

describe('Untertitelsuche aus dem Player', () => {
  it('bleibt der Verwaltung und kennt nur Dateien des Titels', async () => {
    const [first, second] = data.movies;
    const url = `/api/items/${first?.item.id}/subtitles`;
    server.ctx.store.users.create({
      name: 'Zaungast',
      passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    });
    const { web } = await login('Zaungast', 'geheim123');
    expect((await web.call('GET', url)).statusCode).toBe(403);
    expect(
      (await web.call('POST', url, { fileId: 1, language: 'de' })).statusCode,
    ).toBe(403);
    const foreign = `${url}?mediaId=${second?.file.id}`;
    expect((await admin.call('GET', foreign)).statusCode).toBe(404);
    // Die eigene Datei geht durch bis zum fehlenden Schlüssel.
    const own = await admin.call('GET', `${url}?mediaId=${first?.file.id}`);
    expect(own.statusCode).toBe(400);
    expect(own.body).toContain('kein Schlüssel');
  });
});
