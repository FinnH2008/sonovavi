import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlaylistDetail, PlaylistSummary } from '@sonovavi/core';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;
let kid: ReturnType<typeof client>;

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  data = await seed(server);
  server.ctx.store.users.create({
    name: 'Kind',
    passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    maxAge: 6,
  });
  kid = client(server);
  await kid.json('POST', '/api/auth/login', {
    name: 'Kind',
    password: 'geheim123',
  });
});
afterAll(() => server.close());

const movieId = (index: number) => data.movies[index]?.item.id ?? '';
const titles = (list: PlaylistDetail) => list.entries.map((e) => e.item.title);

describe('Wiedergabelisten', () => {
  it('legt an, erweitert, sortiert um und löscht', async () => {
    const created = await admin.json<PlaylistSummary>(
      'POST',
      '/api/playlists',
      {
        name: ' Abend ',
        itemIds: [movieId(0), data.series.id, movieId(0)],
      },
    );
    expect(created).toMatchObject({ name: 'Abend', count: 4 });
    expect(created.runtimeMs).toBeGreaterThan(0);
    expect(created.covers).toHaveLength(3);
    const url = `/api/playlists/${created.id}`;

    let list = await admin.json<PlaylistDetail>('GET', url);
    expect(titles(list)).toEqual([
      'Nachtzug',
      'Folge 1',
      'Folge 2',
      'Nachtzug',
    ]);
    const order = list.entries.map((e) => e.entryId).reverse();
    list = await admin.json<PlaylistDetail>('PATCH', url, {
      name: 'Nacht',
      order,
    });
    expect(list.name).toBe('Nacht');
    expect(list.entries.map((e) => e.entryId)).toEqual(order);

    list = await admin.json<PlaylistDetail>(
      'DELETE',
      `${url}/entries/${order[0]}`,
    );
    expect(list.entries).toHaveLength(3);
    list = await admin.json<PlaylistDetail>('POST', `${url}/entries`, {
      itemIds: [data.season.id],
    });
    expect(list.entries).toHaveLength(5);
    expect(await admin.json('GET', '/api/playlists')).toHaveLength(1);

    const bad = await admin.call('PATCH', url, { order: order.slice(0, 2) });
    expect(bad.statusCode).toBe(400);
    expect((await admin.call('DELETE', url)).statusCode).toBe(204);
    expect((await admin.call('GET', url)).statusCode).toBe(404);
  });

  it('achtet auf Besitz und Altersgrenze', async () => {
    const own = await admin.json<PlaylistSummary>('POST', '/api/playlists', {
      name: 'Meine',
    });
    const url = `/api/playlists/${own.id}`;
    for (const [method, path, body] of [
      ['GET', url, undefined],
      ['PATCH', url, { name: 'x' }],
      ['DELETE', url, undefined],
      ['POST', `${url}/entries`, { itemIds: [movieId(2)] }],
    ] as const) {
      expect((await kid.call(method, path, body)).statusCode).toBe(404);
    }
    expect(await kid.json('GET', '/api/playlists')).toEqual([]);

    const denied = await kid.call('POST', '/api/playlists', {
      name: 'Verboten',
      itemIds: [movieId(0)],
    });
    expect(denied.statusCode).toBe(404);
    const mine = await kid.json<PlaylistSummary>('POST', '/api/playlists', {
      name: 'Kinder',
      itemIds: [movieId(2)],
    });
    expect(mine.count).toBe(1);

    // Wird die Freigabe enger, verschwindet der Eintrag, ohne verloren zu gehen.
    server.ctx.store.items.patch(movieId(2), { rating_age: 12 });
    const hidden = await kid.json<PlaylistDetail>(
      'GET',
      `/api/playlists/${mine.id}`,
    );
    expect(hidden.entries).toEqual([]);
    server.ctx.store.items.patch(movieId(2), { rating_age: 0 });
    const again = await kid.json<PlaylistDetail>(
      'GET',
      `/api/playlists/${mine.id}`,
    );
    expect(titles(again)).toEqual(['Kinderfest']);
  });

  it('weist unsinnige Angaben zurück', async () => {
    for (const body of [{ name: '  ' }, { name: 'x'.repeat(201) }]) {
      const response = await admin.call('POST', '/api/playlists', body);
      expect(response.statusCode).toBe(400);
    }
  });
});
