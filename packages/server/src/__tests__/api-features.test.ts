import { get, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ConnectionPath,
  DiaryStats,
  EveningPoint,
  EveningSuggestion,
  PersonDetail,
  Room,
  SearchResults,
  WallItem,
} from '@sonovavi/core';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  data = await seed(server);
});
afterAll(() => server.close());

const movieId = (index: number) => data.movies[index]?.item.id ?? '';

describe('Entdecken', () => {
  it('findet Titel, Menschen und Zitate', async () => {
    const quote = await admin.json<SearchResults>(
      'GET',
      '/api/search?q=letzte+zug',
    );
    expect(quote.quotes[0]).toMatchObject({
      startMs: 1000,
      item: { title: 'Nachtzug' },
    });
    const person = await admin.json<SearchResults>('GET', '/api/search?q=Ada');
    expect(person.people[0]).toMatchObject({ name: 'Ada Stern', count: 2 });
    const detail = await admin.json<PersonDetail>(
      'GET',
      `/api/people/${person.people[0]?.id}`,
    );
    expect(detail.works).toHaveLength(2);
  });

  it('zeigt Wand und Abendprogramm', async () => {
    const wall = await admin.json<WallItem[]>('GET', '/api/wall');
    expect(wall).toHaveLength(4);
    const field = await admin.json<EveningPoint[]>('GET', '/api/evening/field');
    expect(field[0]?.color).toMatch(/^#/);
    const plans = await admin.json<EveningSuggestion[]>(
      'POST',
      '/api/evening',
      { availableMs: 3_600_000, light: 0.5, pace: 0.5 },
    );
    expect(plans.length).toBeGreaterThan(0);
  });

  it('verbindet zwei Filme über die Besetzung', async () => {
    const path = await admin.json<ConnectionPath>(
      'GET',
      `/api/connect?from=${movieId(0)}&to=${movieId(3)}`,
    );
    expect(
      path.steps.map((s) => (s.kind === 'item' ? s.item.title : s.name)),
    ).toEqual([
      'Nachtzug',
      'Ada Stern',
      'Sommerhaus',
      'Ben Roth',
      'Lange Nacht',
    ]);
    const none = await admin.call(
      'GET',
      `/api/connect?from=${movieId(0)}&to=${movieId(2)}`,
    );
    expect(none.statusCode).toBe(404);
  });
});

describe('Tagebuch und Sammlungen', () => {
  it('zählt und exportiert für Letterboxd', async () => {
    const user = server.ctx.store.users.getByName('Chefin');
    const at = new Date(2026, 2, 3, 20).getTime();
    for (const offset of [0, 86_400_000]) {
      server.ctx.store.watching.savePlay({
        user_id: user?.id ?? '',
        item_id: movieId(0),
        started_at: at + offset,
        ended_at: at + offset,
        watched_ms: 3000,
        completed: 1,
        client: 'Web',
        device: 'Test',
        method: 'direct',
      });
    }
    await admin.json('PUT', `/api/items/${movieId(0)}/stars`, { stars: 4 });
    const csv = await admin.call('GET', '/api/diary/export.csv');
    expect(csv.body.split('\r\n')).toEqual([
      'tmdbID,imdbID,Title,Year,Rating10,WatchedDate,Rewatch',
      '100,tt0,Nachtzug,2000,8,2026-03-03,false',
      '100,tt0,Nachtzug,2000,8,2026-03-04,true',
      '',
    ]);
    const stats = await admin.json<DiaryStats>(
      'GET',
      '/api/diary/stats?year=2026',
    );
    expect(stats).toMatchObject({ count: 2, years: [2026] });
    const [entry] = await admin.json<{ id: string }[]>('GET', '/api/diary');
    await admin.json('PATCH', `/api/diary/${entry?.id}`, { note: 'schön' });
    await admin.json('DELETE', `/api/diary/${entry?.id}`);
  });

  it('pflegt Sammlungen', async () => {
    const made = await admin.json<{ id: string }>('POST', '/api/collections', {
      title: 'Nachtfilme',
      itemIds: [movieId(0), movieId(3)],
    });
    await admin.json('PATCH', `/api/collections/${made.id}`, {
      remove: [movieId(3)],
    });
    const page = await admin.json<{ total: number }>(
      'GET',
      `/api/items?collection=${made.id}`,
    );
    expect(page.total).toBe(1);
    await admin.json('DELETE', `/api/collections/${made.id}`);
  });
});

describe('Gemeinsam schauen', () => {
  it('führt einen Saal und meldet Ereignisse nur an Mitglieder', async () => {
    const guest = client(server);
    await admin.json('POST', '/api/admin/users', { name: 'Gast' });
    await guest.json('POST', '/api/auth/login', { name: 'Gast' });

    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const address = server.app.server.address();
    const port = typeof address === 'object' ? address?.port : 0;
    const login = await server.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { name: 'Gast' },
    });
    const cookie = login.cookies.find((c) => c.name === 'sonovavi_session');
    const stream = await new Promise<IncomingMessage>((resolve) => {
      get(
        {
          port,
          path: '/api/events',
          headers: { cookie: `sonovavi_session=${cookie?.value}` },
        },
        resolve,
      );
    });
    let received = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => (received += chunk));
    expect(stream.headers['content-type']).toContain('text/event-stream');

    const room = await admin.json<Room>('POST', '/api/rooms', {
      itemId: movieId(0),
    });
    expect(room.code).toMatch(/^[A-HJ-NPR-Z]{4}$/);
    // Noch kein Mitglied: Der Gast erfährt nichts.
    await admin.json('POST', `/api/rooms/${room.code}/ready`, { ready: true });
    const joined = await client(server).call(
      'POST',
      `/api/rooms/${room.code}/join`,
    );
    expect(joined.statusCode).toBe(401);

    const second = client(server);
    await second.json('POST', '/api/auth/login', { name: 'Gast' });
    const both = await second.json<Room>(
      'POST',
      `/api/rooms/${room.code.toLowerCase()}/join`,
    );
    expect(both.members).toHaveLength(2);
    await admin.json('POST', `/api/rooms/${room.code}/state`, {
      playing: true,
      positionMs: 1200,
    });
    await admin.json('POST', `/api/rooms/${room.code}/reaction`, {
      emoji: '🍿',
    });
    server.ctx.events.emit({ type: 'scan', running: true, done: 0, total: 1 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toContain('"positionMs":1200');
    expect(received).toContain('🍿');
    expect(received).not.toContain('"type":"scan"');
    expect(received.match(/"type":"room"/g)).toHaveLength(2);
    stream.destroy();
  });
});
