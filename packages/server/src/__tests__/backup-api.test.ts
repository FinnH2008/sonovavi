import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiBackups, ApiTasks } from '@sonovavi/core';
import { createStore } from '@sonovavi/db';
import { applyPendingRestore } from '../backup/service.js';
import { client, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';
const log = Fastify().log;

/** Nur das Datenbankpaket hängt an SQLite; hier braucht es den rohen Zugriff. */
const Sqlite = createRequire(
  new URL('../../../db/package.json', import.meta.url),
)('better-sqlite3') as new (file: string) => {
  exec(sql: string): void;
  close(): void;
};

let server: TestServer;
let admin: ReturnType<typeof client>;
let viewer: ReturnType<typeof client>;
let guest: ReturnType<typeof client>;

beforeAll(async () => {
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
});
afterAll(() => server.close());

const dataDir = () => server.ctx.config.dataDir;
const database = () => server.ctx.paths.database;
const folder = () => path.join(dataDir(), 'backups');

const upload = (body: Buffer | string) =>
  admin.call('PUT', '/api/admin/backups/upload', body as string, {
    'content-type': 'application/octet-stream',
  });

async function makeBackup() {
  const result = await admin.json<ApiBackups>('POST', '/api/admin/backups');
  const [newest] = result.backups;
  if (!newest) throw new Error('Keine Sicherung');
  return newest;
}

describe('Zugriff', () => {
  it('lässt nur die Verwaltung an Sicherungen und Aufgaben', async () => {
    const { name } = await makeBackup();
    const routes = [
      ['GET', '/api/admin/backups'],
      ['POST', '/api/admin/backups'],
      ['GET', `/api/admin/backups/${name}`],
      ['DELETE', `/api/admin/backups/${name}`],
      ['POST', `/api/admin/backups/${name}/restore`],
      ['PUT', '/api/admin/backups/upload'],
      ['DELETE', '/api/admin/restore'],
      ['GET', '/api/admin/tasks'],
      ['PATCH', '/api/admin/tasks/backup'],
      ['POST', '/api/admin/tasks/backup/run'],
    ] as const;
    for (const [method, url] of routes) {
      expect((await guest.call(method, url)).statusCode, url).toBe(401);
      expect((await viewer.call(method, url)).statusCode, url).toBe(403);
    }
    expect(await fs.readdir(folder())).toContain(name);
  });

  it('liefert Sicherungen sonst nirgends aus', async () => {
    const { name } = await makeBackup();
    for (const url of [
      `/backups/${name}`,
      `/data/backups/${name}`,
      '/sonovavi.db',
    ]) {
      expect((await guest.call('GET', url)).statusCode, url).toBe(404);
    }
    const got = await admin.call('GET', `/api/admin/backups/${name}`);
    expect(got.statusCode).toBe(200);
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.headers['content-disposition']).toContain(name);
    expect(got.rawPayload.subarray(0, 15).toString()).toBe('SQLite format 3');
  });
});

describe('Pfade', () => {
  it('nimmt nur selbst vergebene Namen', async () => {
    await fs.writeFile(path.join(dataDir(), 'geheim.db'), 'x');
    const names = [
      '..%2Fsonovavi.db',
      '%2E%2E%2Fgeheim.db',
      '..%5Cgeheim.db',
      'geheim.db',
      'sonovavi-manual-20270101-000000.db%00',
    ];
    for (const name of names) {
      for (const method of ['GET', 'DELETE'] as const) {
        const got = await admin.call(method, `/api/admin/backups/${name}`);
        expect(got.statusCode, `${method} ${name}`).toBe(404);
      }
    }
    await expect(fs.stat(database())).resolves.toBeDefined();
  });

  it('folgt keinem Verweis', async () => {
    await fs.mkdir(folder(), { recursive: true });
    const name = 'sonovavi-manual-20000101-000000.db';
    await fs.symlink(database(), path.join(folder(), name));
    const got = await admin.call('GET', `/api/admin/backups/${name}`);
    expect(got.statusCode).toBe(404);
    await fs.unlink(path.join(folder(), name));
  });
});

describe('Hochladen und Zurückspielen', () => {
  it('lehnt Unbrauchbares ab und lässt nichts liegen', async () => {
    const before = await fs.readdir(folder());
    expect((await upload('kein SQLite')).statusCode).toBe(400);
    expect((await upload('SQLite format 3\0kaputt')).statusCode).toBe(400);

    // Richtige Tabellen, aber mit fremdem Auslöser.
    const { name } = await makeBackup();
    const copy = path.join(os.tmpdir(), `sonovavi-fremd-${String(Date.now())}`);
    await fs.copyFile(path.join(folder(), name), copy);
    const db = new Sqlite(copy);
    db.exec(
      'CREATE TRIGGER fremd AFTER INSERT ON sessions BEGIN UPDATE users SET is_admin = 1; END',
    );
    db.close();
    expect((await upload(await fs.readFile(copy))).statusCode).toBe(400);

    // Ohne Konto für die Verwaltung sperrt man sich aus.
    await fs.rm(copy);
    createStore(copy).close();
    const empty = await upload(await fs.readFile(copy));
    expect(empty.statusCode).toBe(400);
    expect(empty.body).toContain('Verwaltung');
    await fs.rm(copy);

    expect((await fs.readdir(folder())).sort()).toEqual(
      [...before, name].sort(),
    );
  });

  it('begrenzt die Größe', async () => {
    const limit = server.ctx.backups.uploadLimit;
    server.ctx.backups.uploadLimit = 100;
    expect((await upload(Buffer.alloc(101))).statusCode).toBe(413);
    server.ctx.backups.uploadLimit = limit;
  });

  it('spielt erst beim nächsten Start ein und sichert den Stand davor', async () => {
    const made = await makeBackup();
    const content = await admin.call('GET', `/api/admin/backups/${made.name}`);
    const uploaded = await upload(content.rawPayload);
    expect(uploaded.statusCode, uploaded.body).toBe(200);
    const name = uploaded
      .json<ApiBackups>()
      .backups.find((entry) => entry.kind === 'upload')?.name;
    await admin.json('POST', '/api/admin/users', {
      name: 'Neu',
      password: PASSWORD,
    });

    const staged = await admin.json<ApiBackups>(
      'POST',
      `/api/admin/backups/${String(name)}/restore`,
    );
    expect(staged.pending?.name).toBe(name);
    expect(server.ctx.store.users.getByName('Neu')).toBeDefined();

    // Auf einer Kopie des Ordners, wie beim Start ohne offene Datenbank.
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'sonovavi-neu-'));
    const target = path.join(other, 'sonovavi.db');
    await server.ctx.store.backup(target);
    await fs.copyFile(`${database()}.restore`, `${target}.restore`);
    applyPendingRestore(target, log);

    const restored = createStore(target);
    expect(restored.users.getByName('Neu')).toBeUndefined();
    expect(restored.users.getByName('Finn')).toBeDefined();
    restored.close();
    const [safety] = await fs.readdir(path.join(other, 'backups'));
    expect(safety).toMatch(/^sonovavi-vor-restore-/);
    const saved = createStore(path.join(other, 'backups', String(safety)));
    expect(saved.users.getByName('Neu')).toBeDefined();
    saved.close();

    // Eine beschädigte Vormerkung ändert nichts.
    await fs.writeFile(`${target}.restore`, 'kaputt');
    applyPendingRestore(target, log);
    const kept = createStore(target);
    expect(kept.users.getByName('Finn')).toBeDefined();
    kept.close();
    await expect(fs.stat(`${target}.restore`)).rejects.toThrow();
    await fs.rm(other, { recursive: true, force: true });

    const cancelled = await admin.json<ApiBackups>(
      'DELETE',
      '/api/admin/restore',
    );
    expect(cancelled.pending).toBeNull();
    await expect(fs.stat(`${database()}.restore`)).rejects.toThrow();
  });
});

describe('Aufgaben', () => {
  const task = async (id: string) => {
    const result = await admin.json<ApiTasks>('GET', '/api/admin/tasks');
    const found = result.tasks.find((entry) => entry.id === id);
    if (!found) throw new Error(id);
    return found;
  };

  it('sichert auf Zuruf und behält nur die letzten', async () => {
    await admin.json('PATCH', '/api/admin/tasks/backup', { keep: 2 });
    for (let i = 0; i < 4; i += 1) await server.ctx.tasks.run('backup');
    const { backups } = await admin.json<ApiBackups>(
      'GET',
      '/api/admin/backups',
    );
    expect(backups.filter((entry) => entry.kind === 'auto')).toHaveLength(2);
    expect(backups.some((entry) => entry.kind === 'manual')).toBe(true);
    const done = await task('backup');
    expect(done.lastRun?.ok).toBe(true);
    expect(done.keep).toBe(2);
    expect(done.schedule).toEqual({
      mode: 'daily',
      time: '03:00',
      weekday: null,
    });
  });

  it('startet Fälliges nach Plan', async () => {
    await admin.json('PATCH', '/api/admin/tasks/cleanup', {
      schedule: { mode: 'interval', minutes: 5 },
    });
    server.ctx.tasks.tick();
    await server.ctx.tasks.idle();
    const planned = await task('cleanup');
    expect(planned.lastRun).toBeNull();
    expect(planned.nextRunAt).toBeGreaterThan(Date.now());
  });

  it('prüft die Eingaben', async () => {
    const bad = [
      ['backup', { keep: 0 }],
      ['backup', { window: null }],
      ['scan', { schedule: { mode: 'daily', time: '25:00', weekday: null } }],
      ['analysis', { window: { from: '01:00', to: '01:00' } }],
    ] as const;
    for (const [id, body] of bad) {
      const got = await admin.call('PATCH', `/api/admin/tasks/${id}`, body);
      expect(got.statusCode, id).toBe(400);
    }
    const off = await admin.call('POST', '/api/admin/tasks/metadata/run');
    expect(off.statusCode).toBe(409);
    const unknown = await admin.call('POST', '/api/admin/tasks/x/run');
    expect(unknown.statusCode).toBe(404);
  });
});
