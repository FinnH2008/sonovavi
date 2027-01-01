/** Kinderschutz: jeder Weg, auf dem etwas gezeigt oder ausgeliefert wird. */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { ApiUser, PlayTicket } from '@sonovavi/core';
import { censor } from '../api/events.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';
import { jellyfinServer, type JellyfinServer } from './jellyfin-helpers.js';

const PASSWORD = 'geheim123';

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('Testdaten fehlen');
  }
  return value;
}

describe('Weboberfläche', () => {
  let server: TestServer;
  let data: Awaited<ReturnType<typeof seed>>;
  let admin: ReturnType<typeof client>;
  let teen: ReturnType<typeof client>;
  let teenId = '';
  let personId = '';
  let collectionId = '';
  let playlistId = '';

  const train = () => must(data.movies[0]);
  const house = () => must(data.movies[1]);
  const patch = (body: object) =>
    admin.json<ApiUser>('PATCH', `/api/admin/users/${teenId}`, body);
  const status = async (url: string) =>
    (await teen.call('GET', url)).statusCode;

  beforeAll(async () => {
    server = await testServer();
    const { store } = server.ctx;
    admin = client(server);
    await admin.json('POST', '/api/setup', {
      name: 'Chefin',
      password: PASSWORD,
    });
    data = await seed(server);
    teenId = store.users.create({
      name: 'Teen',
      passwordHash: await server.ctx.auth.hashSecret(PASSWORD),
    }).id;
    teen = client(server);
    await teen.json('POST', '/api/auth/login', {
      name: 'Teen',
      password: PASSWORD,
    });

    store.items.setCredits(train().item.id, [
      { name: 'Ada Stern', kind: 'actor' },
      { name: 'Nur Zug', kind: 'actor' },
    ]);
    personId = must(store.items.findPersonByName('Nur Zug')).id;
    store.items.setImage({
      item_id: train().item.id,
      kind: 'poster',
      position: 0,
      source: 'test',
      path: train().file.path,
      width: 1,
      height: 1,
      blurhash: null,
      tag: 'x',
    });
    collectionId = (
      await admin.json<{ id: string }>('POST', '/api/collections', {
        title: 'Nur Züge',
        itemIds: [train().item.id],
      })
    ).id;
    playlistId = (
      await teen.json<{ id: string }>('POST', '/api/playlists', {
        name: 'Meine',
        itemIds: [train().item.id, house().item.id],
      })
    ).id;

    // Erst danach gesperrt: Vorhandenes muss ebenfalls verschwinden.
    store.items.setTags(train().item.id, 'keyword', ['Überfall']);
    store.items.setTags(data.series.id, 'genre', ['Krimi']);
    await patch({ blockedTags: ['überfall', 'Krimi'] });
  });
  afterAll(() => server.close());
  afterEach(() => {
    vi.useRealTimers();
  });

  it('verbirgt gesperrte Titel in allen Listen', async () => {
    const hidden = [
      train().item.id,
      data.series.id,
      must(data.episodes[0]).item.id,
      collectionId,
    ];
    for (const url of [
      '/api/items',
      '/api/items?type=episode',
      '/api/items?type=collection',
      '/api/home',
      '/api/search?q=Zug',
      '/api/search?q=Folge',
      '/api/wall',
      '/api/evening/field',
      `/api/items/${house().item.id}`,
      '/api/playlists',
      `/api/playlists/${playlistId}`,
      '/api/notices',
    ]) {
      const response = await teen.call('GET', url);
      expect(response.statusCode, url).toBe(200);
      for (const id of hidden) expect(response.body, url).not.toContain(id);
    }
    const search = await teen.json<{ people: unknown[]; quotes: unknown[] }>(
      'GET',
      '/api/search?q=Zug',
    );
    expect(search.people).toEqual([]);
    expect(search.quotes).toEqual([]);
  });

  it('beantwortet direkte Aufrufe mit 404', async () => {
    const { item, file } = train();
    const episode = must(data.episodes[0]);
    for (const url of [
      `/api/items/${item.id}`,
      `/api/items/${item.id}/downloads`,
      `/api/items/${data.series.id}/episodes`,
      `/api/items/${collectionId}`,
      `/api/images/${item.id}/poster`,
      `/api/people/${personId}`,
      `/api/people/${personId}/image`,
      `/api/stream/${file.id}`,
      `/api/stream/${episode.file.id}`,
      `/api/download/${file.id}`,
      `/api/trickplay/${file.id}/0.jpg`,
      `/api/subtitles/${file.id}/0.vtt`,
      `/api/intro?itemId=${item.id}`,
      `/api/connect?from=${item.id}&to=${house().item.id}`,
    ]) {
      expect(await status(url), url).toBe(404);
    }
    for (const id of [item.id, episode.item.id, data.series.id]) {
      const play = await teen.call('POST', `/api/play/${id}`, {
        capabilities: {},
      });
      expect(play.statusCode).toBe(404);
    }
    const room = await teen.call('POST', '/api/rooms', { itemId: item.id });
    expect(room.statusCode).toBe(404);
    const add = await teen.call(
      'POST',
      `/api/playlists/${playlistId}/entries`,
      {
        itemIds: [item.id],
      },
    );
    expect(add.statusCode).toBe(404);
  });

  it('schützt fremde Umwandlungen und Säle', async () => {
    const ticket = await admin.json<PlayTicket>(
      'POST',
      `/api/play/${train().item.id}`,
      { capabilities: {} },
    );
    expect(ticket.isHls).toBe(true);
    expect(await status(ticket.url)).toBe(404);
    expect(await status(ticket.url.replace('index.m3u8', '0.ts'))).toBe(404);
    const room = await admin.json<{ code: string }>('POST', '/api/rooms', {
      itemId: train().item.id,
    });
    expect(await status(`/api/rooms/${room.code}`)).toBe(404);
  });

  it('nennt Gesperrtes auch in Ereignissen nicht', () => {
    const shown = censor(
      server.ctx,
      {
        type: 'library',
        itemIds: [train().item.id, house().item.id],
        removedIds: [],
      },
      teenId,
    );
    expect(shown).toMatchObject({ itemIds: [house().item.id] });
  });

  it('verbirgt auf Wunsch Titel ohne Freigabe', async () => {
    const id = house().item.id;
    server.ctx.store.items.patch(id, { rating_age: null });
    expect(await status(`/api/items/${id}`)).toBe(200);
    await patch({ hideUnrated: true });
    expect(await status(`/api/items/${id}`)).toBe(404);
    expect(await status(`/api/stream/${house().file.id}`)).toBe(404);
    await patch({ hideUnrated: false });
    server.ctx.store.items.patch(id, { rating_age: 16 });
  });

  it('hält das Zeitfenster ein', async () => {
    const url = `/api/stream/${house().file.id}`;
    await patch({ watchWindow: { from: 7 * 60, to: 19 * 60 } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 5, 12, 0));
    expect(await status(url)).toBe(200);
    vi.setSystemTime(new Date(2027, 0, 5, 19, 0));
    const refused = await teen.call('GET', url);
    expect(refused.statusCode).toBe(403);
    expect(refused.body).toContain('keine Fernsehzeit');
    expect(await status(`/api/download/${house().file.id}`)).toBe(403);
    const play = await teen.call('POST', `/api/play/${house().item.id}`, {
      capabilities: {},
    });
    expect(play.statusCode).toBe(403);
    // Über Mitternacht.
    await patch({ watchWindow: { from: 20 * 60, to: 2 * 60 } });
    vi.setSystemTime(new Date(2027, 0, 5, 1, 0));
    expect(await status(url)).toBe(200);
    await patch({ watchWindow: null });
  });

  it('beendet die Wiedergabe, wenn die Minuten aufgebraucht sind', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let now = new Date(2027, 0, 6, 12, 0).getTime();
    const later = () => vi.setSystemTime((now += 60_000));
    vi.setSystemTime(now);
    await patch({ dailyMinutes: 2 });
    const ticket = await teen.json<PlayTicket>(
      'POST',
      `/api/play/${house().item.id}`,
      { capabilities: {} },
    );
    const report = async (paused: boolean) =>
      (
        await teen.json<{ stopped?: { message: string } }>(
          'POST',
          `/api/play/session/${ticket.sessionId}/progress`,
          { positionMs: 1000, paused },
        )
      ).stopped;
    expect(await report(false)).toBeUndefined();
    later();
    // Pausen zählen nicht.
    expect(await report(true)).toBeUndefined();
    expect(await status(ticket.url)).toBe(200);
    later();
    expect((await report(false))?.message).toContain('aufgebraucht');
    expect(await status(ticket.url)).not.toBe(200);
    expect(await status(`/api/stream/${house().file.id}`)).toBe(403);
    // Am nächsten Tag geht es weiter.
    vi.setSystemTime(new Date(2027, 0, 7, 12, 0));
    expect(await status(`/api/stream/${house().file.id}`)).toBe(200);
    await patch({ dailyMinutes: null });
  });

  it('zählt auch Abrufe ohne Fortschrittsmeldung', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = new Date(2027, 0, 8, 12, 0).getTime();
    vi.setSystemTime(now);
    await patch({ dailyMinutes: 1 });
    const url = `/api/stream/${house().file.id}`;
    expect(await status(url)).toBe(200);
    vi.setSystemTime(now + 61_000);
    expect(await status(url)).toBe(403);
    await patch({ dailyMinutes: null });
  });

  it('setzt die Rechte durch', async () => {
    await patch({ canWatchTogether: false, canEditPlaylists: false });
    const forbidden = [
      ['POST', '/api/rooms', { itemId: house().item.id }],
      ['POST', '/api/playlists', { name: 'Neu' }],
      ['PATCH', `/api/playlists/${playlistId}`, { name: 'Anders' }],
      ['POST', `/api/playlists/${playlistId}/entries`, { itemIds: [] }],
      ['DELETE', `/api/playlists/${playlistId}`, undefined],
    ] as const;
    for (const [method, url, body] of forbidden) {
      const response = await teen.call(method, url, body);
      expect(response.statusCode, `${method} ${url}`).toBe(403);
    }
    expect(await status(`/api/playlists/${playlistId}`)).toBe(200);
    await patch({ canWatchTogether: true, canEditPlaylists: true });
  });

  it('lässt nur die Verwaltung Grenzen ändern', async () => {
    const own = await teen.call('PATCH', `/api/admin/users/${teenId}`, {
      blockedTags: [],
    });
    expect(own.statusCode).toBe(403);
    await teen.call('PATCH', '/api/me', { blockedTags: [] });
    expect(await status(`/api/items/${train().item.id}`)).toBe(404);
  });
});

describe('Jellyfin-Apps', () => {
  let server: JellyfinServer;
  let token = '';
  let bossToken = '';

  const auth = (value = token) => ({ 'x-emby-token': value });
  const get = (url: string, headers: Record<string, string> = auth()) =>
    server.app.inject({ method: 'GET', url, headers });
  const post = (url: string, payload: object = {}, value = token) =>
    server.app.inject({ method: 'POST', url, headers: auth(value), payload });

  beforeAll(async () => {
    server = await jellyfinServer();
    const { store, ids } = server;
    const teen = store.users.create({
      name: 'Teen',
      passwordHash: server.admin.password_hash,
    });
    store.users.update(teen.id, { blocked_tags: '["Anfang"]' });
    token = await server.login('Teen', 'teen');
    bossToken = await server.login('Chefin', 'chefin');
    expect(ids.film.id).toBeTruthy();
  });
  afterAll(() => server.close());
  afterEach(() => {
    vi.useRealTimers();
  });

  it('verbirgt gesperrte Titel in Listen, Suche und Personen', async () => {
    const { film, collection } = server.ids;
    for (const url of [
      '/Items?recursive=true',
      '/Items?searchTerm=Anfang&recursive=true',
      `/Items?ids=${film.id}`,
      `/Items?parentId=${collection.id}`,
      '/Items/Latest',
      '/Items/Suggestions',
      '/Search/Hints?searchTerm=Anfang',
      '/Search/Hints?searchTerm=Ben',
      '/Persons',
      '/Movies/Recommendations',
    ]) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(200);
      expect(response.body, url).not.toContain(film.id);
      expect(response.body, url).not.toContain('Ben Spiel');
    }
  });

  it('liefert weder Dateien noch Bilder noch Untertitel', async () => {
    const { film, filmFile } = server.ids;
    const person = must(server.store.items.findPersonByName('Ben Spiel'));
    // Auch eine Freigabe des Erwachsenen für diese Adresse hilft nicht weiter.
    await post(`/Items/${film.id}/PlaybackInfo`, {}, bossToken);
    for (const url of [
      `/Items/${film.id}`,
      `/Items/${filmFile.id}`,
      `/Items/${film.id}/Images`,
      `/Items/${film.id}/Images/Primary`,
      `/Items/${film.id}/Images/Backdrop/0`,
      `/Items/${person.id}/Images/Primary`,
      '/Persons/Ben%20Spiel/Images/Primary',
      `/Videos/${film.id}/stream?static=true`,
      `/Videos/${filmFile.id}/stream?static=true`,
      `/Items/${film.id}/File`,
      `/Items/${film.id}/Download`,
      `/Videos/${film.id}/${film.id}/Subtitles/2/Stream.vtt`,
      `/Videos/${film.id}/${film.id}/Subtitles/2/subtitles.m3u8`,
      `/Videos/${film.id}/Trickplay/320/tiles.m3u8`,
      `/Videos/${film.id}/AdditionalParts`,
      `/Videos/${film.id}/master.m3u8`,
      `/MediaSegments/${film.id}`,
      `/Items/${film.id}/Similar`,
      `/Items/${film.id}/Intros`,
    ]) {
      expect((await get(url)).statusCode, url).toBe(404);
    }
    expect((await post(`/Items/${film.id}/PlaybackInfo`)).statusCode).toBe(404);
    expect((await post(`/UserPlayedItems/${film.id}`)).statusCode).toBe(404);
    const list = await post(`/Playlists?name=x&ids=${film.id}`);
    const { Id } = list.json<{ Id: string }>();
    expect((await get(`/Playlists/${Id}/Items`)).body).not.toContain(film.id);
  });

  it('zeigt als Bibliotheksbild nie Gesperrtes', async () => {
    const url = `/Items/${server.ids.movies.id}/Images/Primary`;
    // Jedes Bild der Filme ist für irgendein Konto gesperrt.
    expect((await get(url, {})).statusCode).toBe(404);
  });

  it('gilt für Abrufe ohne Anmeldung nach einer Freigabe', async () => {
    const { kidsFilm } = server.ids;
    const teen = must(server.store.users.getByName('Teen'));
    await post(`/Items/${kidsFilm.id}/PlaybackInfo`);
    const url = `/Videos/${kidsFilm.id}/stream?static=true`;
    expect((await get(url, {})).statusCode).toBe(200);
    // Ein Fenster, das erst in einer Stunde beginnt.
    const now = new Date();
    const minute = now.getHours() * 60 + now.getMinutes();
    server.store.users.update(teen.id, {
      window_from: (minute + 60) % 1440,
      window_to: (minute + 120) % 1440,
    });
    for (const headers of [{}, auth()]) {
      expect((await get(url, headers)).statusCode).toBe(403);
    }
    const info = await post(`/Items/${kidsFilm.id}/PlaybackInfo`);
    expect(info.statusCode).toBe(403);
    expect(info.body).toContain('keine Fernsehzeit');
    for (const path of ['File', 'Download']) {
      expect((await get(`/Items/${kidsFilm.id}/${path}`)).statusCode).toBe(403);
    }
    server.store.users.update(teen.id, { window_from: null, window_to: null });
  });

  it('beendet die Wiedergabe nach der Tagesgrenze', async () => {
    const { kidsFilm } = server.ids;
    const teen = must(server.store.users.getByName('Teen'));
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = new Date(2027, 0, 9, 12, 0).getTime();
    vi.setSystemTime(now);
    server.store.users.update(teen.id, { daily_minutes: 1 });
    const report = {
      ItemId: kidsFilm.id,
      PlaySessionId: 'abc',
      PositionTicks: 0,
    };
    expect((await post('/Sessions/Playing', report)).statusCode).toBe(204);
    vi.setSystemTime(now + 61_000);
    await post('/Sessions/Playing/Progress', report);
    expect(server.ctx.playback.nowPlaying()).toEqual([]);
    const url = `/Videos/${kidsFilm.id}/stream?static=true`;
    expect((await get(url)).statusCode).toBe(403);
    server.store.users.update(teen.id, { daily_minutes: null });
  });

  it('achtet das Recht an Wiedergabelisten', async () => {
    const teen = must(server.store.users.getByName('Teen'));
    const created = await post('/Playlists?name=y');
    const { Id } = created.json<{ Id: string }>();
    server.store.users.update(teen.id, { can_playlists: 0 });
    expect((await post('/Playlists?name=z')).statusCode).toBe(403);
    expect((await post(`/Playlists/${Id}`, { Name: 'n' })).statusCode).toBe(
      403,
    );
    const remove = await server.app.inject({
      method: 'DELETE',
      url: `/Items/${Id}`,
      headers: auth(),
    });
    expect(remove.statusCode).toBe(403);
  });
});
