/**
 * Übernahme gegen nachgestellte Server. Jellyfin nach den Typen aus
 * `@jellyfin/sdk`, Plex nach der OpenAPI-Beschreibung und python-plexapi.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TransferReport, TransferUser } from '@sonovavi/core';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';
const TOKEN = 'streng-geheimes-token-42';
const ticks = (ms: number) => ms * 10_000;

let server: TestServer;
let admin: ReturnType<typeof client>;
let viewer: ReturnType<typeof client>;
let data: Awaited<ReturnType<typeof seed>>;
let kim: string;
let admins: string;
let source: Server;
let url: string;
let fail = 0;
const seen: string[] = [];

const jellyfinItems = [
  {
    Id: 'm0',
    Type: 'Movie',
    Name: 'Anders benannt',
    ProviderIds: { Imdb: 'tt0' },
    UserData: {
      Played: true,
      PlayCount: 2,
      LastPlayedDate: '2025-03-01T20:00:00.0000000Z',
      IsFavorite: true,
      Rating: 9,
    },
  },
  {
    Id: 'm1',
    Type: 'Movie',
    Name: 'Sommerhaus',
    ProductionYear: 2001,
    UserData: {
      Played: false,
      PlaybackPositionTicks: ticks(1200),
      LastPlayedDate: '2025-03-02T20:00:00Z',
    },
  },
  {
    Id: 's',
    Type: 'Series',
    Name: 'Hafenkante',
    UserData: { IsFavorite: true },
  },
  {
    Id: 'e2',
    Type: 'Episode',
    Name: 'Zweite',
    SeriesId: 's',
    ParentIndexNumber: 1,
    IndexNumber: 2,
    UserData: { Played: true, PlayCount: 1 },
  },
  {
    Id: 'x',
    Type: 'Movie',
    Name: 'Gibt es nicht',
    ProductionYear: 1990,
    UserData: { Played: true },
  },
  { Id: 'y', Type: 'Movie', Name: 'Nie gesehen', UserData: { Played: false } },
];

const plexMovies = [
  {
    ratingKey: '10',
    type: 'movie',
    title: 'Night Train',
    year: 2000,
    Guid: [{ id: 'tmdb://100' }],
    viewCount: 1,
    lastViewedAt: 1_740_000_000,
    userRating: 7,
  },
  {
    ratingKey: '11',
    type: 'movie',
    title: 'Lange Nacht',
    year: 2003,
    guid: 'com.plexapp.agents.imdb://tt3?lang=de',
    viewOffset: 1500,
    lastViewedAt: 1_740_000_100,
  },
];

function answer(path: string, query: URLSearchParams): unknown {
  const start = Number(
    query.get('startIndex') ?? query.get('X-Plex-Container-Start') ?? 0,
  );
  // Immer nur zwei je Seite, damit geblättert werden muss.
  const items = (all: unknown[]) => ({
    Items: all.slice(start, start + 2),
    TotalRecordCount: all.length,
  });
  const metadata = (all: unknown[]) => ({
    MediaContainer: {
      totalSize: all.length,
      Metadata: all.slice(start, start + 2),
    },
  });
  switch (path) {
    case '/Users':
      return [{ Id: 'jf1', Name: 'Kim' }];
    case '/Items':
      return items(
        query.get('includeItemTypes') === 'Playlist'
          ? [{ Id: 'p', Type: 'Playlist', Name: 'Abende' }]
          : jellyfinItems,
      );
    case '/Playlists/p/Items':
      return items([jellyfinItems[1], jellyfinItems[0]]);
    case '/library/sections':
      return { MediaContainer: { Directory: [{ key: '1', type: 'movie' }] } };
    case '/accounts':
      return {
        MediaContainer: {
          Account: [
            { id: 0, name: '' },
            { id: 1, name: 'Besitz' },
            { id: 7, name: 'Kim' },
          ],
        },
      };
    case '/library/sections/1/all':
      return metadata(plexMovies);
    case '/playlists':
      return metadata([{ ratingKey: '90', title: 'Nachts', smart: false }]);
    case '/playlists/90/items':
      return metadata([plexMovies[1]]);
    case '/status/sessions/history/all':
      return metadata([
        { ratingKey: '10', type: 'movie', title: 'Night Train', viewedAt: 100 },
        { ratingKey: '10', type: 'movie', title: 'Night Train', viewedAt: 200 },
      ]);
    default:
      return undefined;
  }
}

beforeAll(async () => {
  source = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://x');
    seen.push(request.url ?? '');
    const authorized =
      request.headers.authorization === `MediaBrowser Token="${TOKEN}"` ||
      request.headers['x-plex-token'] === TOKEN;
    const body = answer(pathname, searchParams);
    const status = fail || (!authorized ? 401 : body ? 200 : 404);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(status === 200 ? body : { error: TOKEN }));
  });
  await new Promise<void>((done) => source.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${String((source.address() as AddressInfo).port)}`;

  server = await testServer();
  admin = client(server);
  viewer = client(server);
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
  kim = server.ctx.store.users.getByName('Kim')?.id ?? '';
  admins = server.ctx.store.users.getByName('Finn')?.id ?? '';
  data = await seed(server);
});
afterAll(async () => {
  await server.close();
  source.close();
});

const body = (kind: 'jellyfin' | 'plex', mapping: [string, string][]) => ({
  kind,
  url: `${url}/`,
  token: TOKEN,
  playlists: true,
  watchlist: false,
  mapping: mapping.map(([sourceId, userId]) => ({ sourceId, userId })),
});
const run = (step: 'preview' | 'apply', input: object) =>
  admin.json<TransferReport>('POST', `/api/admin/transfer/${step}`, input);
const state = (userId: string, index: number) =>
  server.ctx.store.watching.get(userId, data.movies[index]?.item.id ?? '');

describe('Übernahme', () => {
  it('ist der Verwaltung vorbehalten', async () => {
    for (const step of ['users', 'preview', 'apply']) {
      const path = `/api/admin/transfer/${step}`;
      expect((await client(server).call('POST', path)).statusCode).toBe(401);
      expect((await viewer.call('POST', path)).statusCode).toBe(403);
    }
  });

  it('übernimmt aus Jellyfin erst nach der Vorschau und nur einmal', async () => {
    const { users } = await admin.json<{ users: TransferUser[] }>(
      'POST',
      '/api/admin/transfer/users',
      { kind: 'jellyfin', url, token: TOKEN },
    );
    expect(users).toEqual([{ id: 'jf1', name: 'Kim' }]);

    // Hier neuer: Sommerhaus wurde nach dem fremden Stand angesehen.
    const house = data.movies[1]?.item.id ?? '';
    server.ctx.store.watching.setPlayed(admins, house, true, Date.now());

    const input = body('jellyfin', [['jf1', kim]]);
    const preview = await run('preview', input);
    expect(preview.applied).toBe(false);
    expect(preview.unmatched).toEqual(['Gibt es nicht (1990)']);
    expect(preview.accounts[0]).toMatchObject({
      changed: 4,
      watched: 2,
      resume: 1,
      ratings: 1,
      favorites: 2,
      playlists: 1,
      playlistEntries: 2,
    });
    expect(state(kim, 0)).toBeUndefined();

    await run('apply', input);
    expect(state(kim, 0)).toMatchObject({
      played: 1,
      play_count: 2,
      stars: 4.5,
      favorite: 1,
      last_played_at: Date.parse('2025-03-01T20:00:00Z'),
    });
    expect(state(kim, 1)).toMatchObject({ played: 0, position_ms: 1200 });
    const { watching, playlists } = server.ctx.store;
    expect(watching.get(kim, data.series.id)?.favorite).toBe(1);
    expect(watching.get(kim, data.episodes[1]?.item.id ?? '')?.played).toBe(1);
    expect(playlists.list(kim).map((list) => list.name)).toEqual(['Abende']);

    const again = await run('apply', input);
    expect(again.accounts[0]).toMatchObject({
      changed: 0,
      unchanged: 4,
      playlists: 0,
    });

    await run('apply', body('jellyfin', [['jf1', admins]]));
    expect(state(admins, 1)).toMatchObject({ played: 1, position_ms: 0 });
  });

  it('übernimmt aus Plex Besitzer und Verlauf anderer Konten', async () => {
    const { users } = await admin.json<{ users: TransferUser[] }>(
      'POST',
      '/api/admin/transfer/users',
      { kind: 'plex', url, token: TOKEN },
    );
    expect(users.map((user) => user.id)).toEqual(['token', '7']);
    for (const id of [kim, admins]) {
      for (const movie of data.movies) {
        server.ctx.store.watching.setPlayed(id, movie.item.id, false);
        server.ctx.store.watching.setStars(id, movie.item.id, null);
      }
    }
    const report = await run(
      'apply',
      body('plex', [
        ['token', admins],
        ['7', kim],
      ]),
    );
    expect(report.unmatchedTotal).toBe(0);
    expect(state(admins, 0)).toMatchObject({ played: 1, stars: 3.5 });
    expect(state(admins, 3)).toMatchObject({ played: 0, position_ms: 1500 });
    expect(state(kim, 0)).toMatchObject({
      played: 1,
      play_count: 2,
      last_played_at: 200_000,
    });
    expect(seen.some((entry) => entry.includes('accountID=7'))).toBe(true);
  });

  it('verrät das Token in keinem Fehler und keiner Adresse', async () => {
    const write = vi.spyOn(process.stdout, 'write');
    for (const status of [401, 500, 302]) {
      fail = status;
      const response = await admin.call(
        'POST',
        '/api/admin/transfer/preview',
        body('plex', [['token', admins]]),
      );
      expect(response.statusCode).toBe(502);
      expect(response.body).not.toContain(TOKEN);
    }
    fail = 0;
    const odd = await admin.call('POST', '/api/admin/transfer/users', {
      kind: 'plex',
      url,
      token: `${TOKEN}\nx`,
    });
    expect(odd.statusCode).toBe(400);
    expect(odd.body).not.toContain(TOKEN);
    expect(seen.join()).not.toContain(TOKEN);
    expect(JSON.stringify(write.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(server.ctx.logs)).not.toContain(TOKEN);
    write.mockRestore();
  });
});
