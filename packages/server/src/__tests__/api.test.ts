import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CardItem,
  HomeData,
  ItemDetail,
  Page,
  PlayTicket,
  SearchResults,
} from '@sonovavi/core';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;
let kid: ReturnType<typeof client>;

const capabilities = { h264: true, aac: true };

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  data = await seed(server);
  await admin.json('POST', '/api/admin/users', {
    name: 'Mika',
    password: 'mikamika',
    maxAge: 6,
    libraryIds: [data.films.id],
  });
  kid = client(server);
  await kid.json('POST', '/api/auth/login', {
    name: 'Mika',
    password: 'mikamika',
  });
});
afterAll(() => server.close());

const movie = (index: number) => {
  const found = data.movies[index];
  if (!found) throw new Error('Film fehlt');
  return found;
};

describe('Titel', () => {
  it('baut die Startseite ohne leere Reihen', async () => {
    const home = await admin.json<HomeData>('GET', '/api/home');
    expect(home.hero.length).toBeGreaterThanOrEqual(4);
    expect(home.shelves.map((s) => s.id)).toContain('new');
    for (const shelf of home.shelves) {
      expect(shelf.items.length).toBeGreaterThanOrEqual(3);
    }
    const again = await admin.json<HomeData>('GET', '/api/home');
    expect(again.hero.map((c) => c.id)).toEqual(home.hero.map((c) => c.id));
  });

  it('liefert Liste, Filter und Detail', async () => {
    const page = await admin.json<Page<CardItem>>(
      'GET',
      `/api/items?type=movie&library=${data.films.id}&limit=2`,
    );
    expect(page.total).toBe(4);
    expect(page.items).toHaveLength(2);
    expect(page.items[0]?.light).toHaveLength(192);
    expect(page.items[0]?.genres).toEqual(['Drama']);

    const detail = await admin.json<ItemDetail>(
      'GET',
      `/api/items/${movie(0).item.id}`,
    );
    expect(detail.files[0]?.videoCodec).toBe('h264');
    expect(detail.files[0]?.path).toContain('Nachtzug');
    expect(detail.playTarget?.label).toBe('Abspielen');
    expect(detail.lightTrack?.words).toHaveLength(3);
    expect(detail.looksLike.length).toBeGreaterThan(0);
    expect(detail.similar.length).toBeGreaterThan(0);

    const show = await admin.json<ItemDetail>(
      'GET',
      `/api/items/${data.series.id}`,
    );
    expect(show.seasons).toHaveLength(1);
    expect(show.playTarget?.label).toBe('S1 F1 abspielen');
    const episodes = await admin.json<Page<CardItem>>(
      'GET',
      `/api/items/${data.series.id}/episodes?season=1`,
    );
    expect(episodes.items.map((e) => e.number)).toEqual([1, 2]);
  });

  it('schützt Kinderkonto und fremde Bibliothek', async () => {
    const page = await kid.json<Page<CardItem>>('GET', '/api/items');
    expect(page.items.map((i) => i.title)).toEqual(['Kinderfest']);
    for (const url of [
      `/api/items/${movie(0).item.id}`,
      `/api/items/${data.series.id}`,
      `/api/stream/${movie(0).file.id}`,
      `/api/subtitles/${movie(0).file.id}/0.vtt`,
    ]) {
      expect((await kid.call('GET', url)).statusCode, url).toBe(404);
    }
    const play = await kid.call('POST', `/api/play/${movie(0).item.id}`, {
      capabilities,
    });
    expect(play.statusCode).toBe(404);
    const search = await kid.json<SearchResults>('GET', '/api/search?q=zug');
    expect(search.quotes).toEqual([]);
    for (const url of ['/api/admin/status', '/api/admin/libraries']) {
      expect((await kid.call('GET', url)).statusCode).toBe(403);
    }
    expect(
      (await kid.call('PUT', `/api/items/${movie(2).item.id}`, { title: 'x' }))
        .statusCode,
    ).toBe(403);
  });
});

describe('Abspielen', () => {
  it('spielt direkt, merkt Fortschritt und liefert Bereiche', async () => {
    const { item, file } = movie(1);
    const ticket = await admin.json<PlayTicket>(
      'POST',
      `/api/play/${item.id}`,
      { capabilities },
    );
    expect(ticket).toMatchObject({
      method: 'direct',
      isHls: false,
      url: `/api/stream/${file.id}`,
      subtitleIndex: -1,
    });
    const base = `/api/play/session/${ticket.sessionId}`;
    await admin.json('POST', `${base}/progress`, {
      positionMs: 0,
      paused: false,
    });
    // sendBeacon schickt Text.
    const stop = await admin.call(
      'POST',
      `${base}/stop`,
      JSON.stringify({ positionMs: 2900, paused: true }),
      { 'content-type': 'text/plain;charset=UTF-8' },
    );
    expect(stop.statusCode).toBe(200);
    expect((await admin.call('POST', `${base}/stop`, {})).statusCode).toBe(404);
    const detail = await admin.json<ItemDetail>('GET', `/api/items/${item.id}`);
    expect(detail.played).toBe(true);

    const all = await admin.call('GET', ticket.url);
    expect(all.statusCode).toBe(200);
    const size = all.rawPayload.length;
    const part = await admin.call('GET', ticket.url, undefined, {
      range: 'bytes=10-19',
    });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 10-19/${size}`);
    expect(part.rawPayload).toEqual(all.rawPayload.subarray(10, 20));
    const suffix = await admin.call('GET', ticket.url, undefined, {
      range: 'bytes=-5',
    });
    expect(suffix.rawPayload).toEqual(all.rawPayload.subarray(size - 5));
    const beyond = await admin.call('GET', ticket.url, undefined, {
      range: `bytes=${size}-`,
    });
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers['content-range']).toBe(`bytes */${size}`);
    const stale = await admin.call('GET', ticket.url, undefined, {
      range: 'bytes=0-1',
      'if-range': '"alt"',
    });
    expect(stale.statusCode).toBe(200);
    const head = await admin.call('HEAD', ticket.url);
    expect(head.headers['content-length']).toBe(String(size));
    expect(head.rawPayload).toHaveLength(0);
  });

  it('wandelt über HLS um, wenn der Browser den Ton nicht kann', async () => {
    const ticket = await admin.json<PlayTicket>(
      'POST',
      `/api/play/${movie(3).item.id}`,
      { capabilities: { h264: true, opus: true } },
    );
    expect(ticket.isHls).toBe(true);
    const list = await admin.call('GET', ticket.url);
    expect(list.statusCode).toBe(200);
    const lines = list.body.split('\n');
    const init = /URI="([^"]+)"/.exec(list.body)?.[1];
    const segment = lines.find((line) => line && !line.startsWith('#'));
    const prefix = ticket.url.replace('index.m3u8', '');
    for (const name of [init, segment]) {
      if (!name) continue;
      const response = await admin.call('GET', `${prefix}${name}`);
      expect(response.statusCode, name).toBe(200);
    }
    expect((await kid.call('GET', ticket.url)).statusCode).toBe(404);
    const stop = (session: string) =>
      admin.json('POST', `/api/play/session/${session}/stop`, {
        positionMs: 0,
        paused: true,
      });
    // Nach dem Neuladen der Seite meldet sich die alte Vorstellung erst ab,
    // wenn die neue schon läuft.
    const reloaded = await admin.json<PlayTicket>(
      'POST',
      `/api/play/${movie(3).item.id}`,
      { capabilities: { h264: true, opus: true } },
    );
    await stop(ticket.sessionId);
    expect((await admin.call('GET', reloaded.url)).statusCode).toBe(200);
    await stop(reloaded.sessionId);
    expect((await admin.call('GET', reloaded.url)).statusCode).toBe(404);
  });

  it('richtet das Vorprogramm nach den Einstellungen', async () => {
    const url = `/api/intro?itemId=${movie(3).item.id}`;
    expect(await admin.json('GET', url)).toEqual({
      intro: true,
      trailers: [],
    });
    await admin.json('PUT', '/api/me/preferences', { introBeforePlay: 'off' });
    expect(await admin.json('GET', url)).toEqual({
      intro: false,
      trailers: [],
    });
  });
});

describe('Server', () => {
  it('meldet Gesundheit, Kopfzeilen und alte Vorsätze', async () => {
    const health = await admin.call('GET', '/emby/healthz');
    expect(health.json()).toEqual({ status: 'ok' });
    expect(health.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    expect((await admin.call('GET', '/web/index.html')).headers.location).toBe(
      '/',
    );
    const missing = await admin.call('GET', '/api/gibtsnicht', undefined, {
      accept: 'text/html',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toHaveProperty('error.code', 'not_found');
  });
});
