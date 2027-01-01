import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HistoryEntry, HistoryStats, LogEntry } from '@sonovavi/core';
import { createLogBuffer, redact } from '../log.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';

let server: TestServer;
let admin: ReturnType<typeof client>;
let viewer: ReturnType<typeof client>;
let content: Awaited<ReturnType<typeof seed>>;
const logs = createLogBuffer({ secrets: ['tmdb-schluessel-0815'], size: 50 });

beforeAll(async () => {
  server = await testServer({ LOG_LEVEL: 'info' }, { logs });
  content = await seed(server);
  admin = client(server);
  viewer = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Finn',
    password: PASSWORD,
  });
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

const kim = () => {
  const user = server.ctx.store.users.getByName('Kim');
  if (!user) throw new Error('Konto fehlt');
  return user;
};

async function startPlaying() {
  const movie = content.movies[0];
  if (!movie) throw new Error('Film fehlt');
  const ticket = await viewer.json<{ sessionId: string }>(
    'POST',
    `/api/play/${movie.item.id}`,
    { capabilities: { h264: true, aac: true } },
  );
  const progress = (positionMs: number) =>
    viewer.json<{ stopped?: { message?: string } }>(
      'POST',
      `/api/play/session/${ticket.sessionId}/progress`,
      { positionMs },
    );
  await progress(0);
  await progress(2000);
  return { ...ticket, progress, item: movie.item };
}

describe('Verlauf, Beenden und Protokoll', () => {
  it('ist nur für die Verwaltung da', async () => {
    const stranger = client(server);
    for (const url of [
      '/api/admin/history',
      '/api/admin/history/stats',
      '/api/admin/log',
      '/api/admin/log/download',
    ]) {
      expect((await viewer.call('GET', url)).statusCode, url).toBe(403);
      expect((await stranger.call('GET', url)).statusCode, url).toBe(401);
    }
    const stop = { userId: kim().id, sessionId: 'x' };
    const denied = await viewer.call('POST', '/api/admin/playing/stop', stop);
    expect(denied.statusCode).toBe(403);
  });

  it('zeigt den Verlauf aller Konten ohne Notizen', async () => {
    const movie = content.movies[1];
    if (!movie) throw new Error('Film fehlt');
    const id = server.ctx.store.watching.savePlay({
      user_id: kim().id,
      item_id: movie.item.id,
      started_at: 1_000_000,
      ended_at: 2_000_000,
      watched_ms: 900_000,
      completed: 1,
      client: 'App',
      device: 'Fernseher',
      method: 'transcode',
    });
    server.ctx.store.watching.setNote(id, kim().id, 'nur für mich');

    const response = await admin.call('GET', '/api/admin/history');
    expect(response.body).not.toContain('nur für mich');
    expect(response.json<HistoryEntry[]>()).toMatchObject([
      {
        userName: 'Kim',
        title: 'Sommerhaus',
        device: 'Fernseher',
        method: 'transcode',
        watchedMs: 900_000,
      },
    ]);

    const stats = await admin.json<HistoryStats>(
      'GET',
      `/api/admin/history/stats?userId=${kim().id}&to=3000000`,
    );
    expect(stats).toMatchObject({
      plays: 1,
      watchedMs: 900_000,
      accounts: [{ name: 'Kim', plays: 1 }],
      titles: [{ title: 'Sommerhaus', plays: 1 }],
    });
    expect(stats.days).toHaveLength(1);
    expect(await admin.json('GET', '/api/admin/history?from=3000000')).toEqual(
      [],
    );
  });

  it('beendet eine laufende Wiedergabe mit Nachricht', async () => {
    const playing = await startPlaying();
    const told: unknown[] = [];
    const off = server.ctx.events.on((event) => {
      if (event.type === 'stopped') told.push(event);
    });
    const body = {
      userId: kim().id,
      sessionId: playing.sessionId,
      message: 'Essen ist fertig',
    };
    expect(
      await admin.json('POST', '/api/admin/playing/stop', body),
    ).toMatchObject({ ok: true, notified: true });
    off();
    expect(told).toMatchObject([{ message: 'Essen ist fertig' }]);
    expect(server.ctx.playback.nowPlaying()).toEqual([]);
    expect(await playing.progress(2500)).toMatchObject({
      stopped: { message: 'Essen ist fertig' },
    });
    expect(server.ctx.playback.nowPlaying()).toEqual([]);
    const again = await admin.call('POST', '/api/admin/playing/stop', body);
    expect(again.statusCode).toBe(404);
  });

  it('führt das Protokoll ohne Geheimnisse', async () => {
    server.ctx.log.warn(
      {
        password: 'hunter2hunter',
        nested: { apiKey: 'abc123def' },
        url: 'https://x.invalid/a?api_key=ganzgeheim&x=1',
      },
      'Dienst mit tmdb-schluessel-0815 gescheitert',
    );
    const response = await admin.call('GET', '/api/admin/log?level=warn');
    const entries = response.json<LogEntry[]>();
    expect(entries[0]?.level).toBe('warn');
    expect(entries.every((e) => e.level !== 'info')).toBe(true);
    const file = await admin.call('GET', '/api/admin/log/download');
    expect(file.headers['content-disposition']).toContain('attachment');
    for (const secret of [
      'hunter2hunter',
      'abc123def',
      'ganzgeheim',
      'tmdb-schluessel-0815',
      PASSWORD,
    ]) {
      expect(response.body).not.toContain(secret);
      expect(file.body).not.toContain(secret);
    }
  });
});

describe('Schwärzen', () => {
  it.each([
    'GET /x?api_key=GEHEIM&a=1',
    'GET /x?ApiKey=GEHEIM',
    'MediaBrowser Client="a", Token="GEHEIM"',
    'Authorization: Bearer GEHEIM',
    'cookie sonovavi_session=GEHEIM; path=/',
    'password: GEHEIM',
    '{"password":"GEHEIM"}',
    'Error: {\\"token\\":\\"GEHEIM\\"}',
    "{ apikey: 'GEHEIM' }",
    'https://finn:GEHEIM@host/pfad',
    'hash $scrypt$ln=15,r=8,p=1$GEHEIM$GEHEIM',
  ])('%s', (text) => {
    expect(redact(text)).not.toContain('GEHEIM');
  });

  it('lässt gewöhnlichen Text stehen', () => {
    const text = 'Einlesen fertig: 12 Filme in /filme';
    expect(redact(text)).toBe(text);
  });

  it('begrenzt die Menge und hält Fehler fest', () => {
    const buffer = createLogBuffer({ size: 3 });
    buffer.write(JSON.stringify({ level: 50, msg: 'Fehler' }));
    for (let i = 0; i < 20; i += 1) {
      buffer.write(JSON.stringify({ level: 30, msg: 'x'.repeat(50_000) }));
    }
    const entries = buffer.entries('trace');
    expect(entries).toHaveLength(4);
    expect(entries.at(-1)?.message).toBe('Fehler');
    expect(entries[0]?.message.length).toBeLessThan(1100);
  });
});
