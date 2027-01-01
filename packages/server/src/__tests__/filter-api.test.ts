import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CardItem,
  FilterOptions,
  FilterRules,
  Page,
  SavedFilter,
} from '@sonovavi/core';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';

let server: TestServer;
let admin: ReturnType<typeof client>;
let kid: ReturnType<typeof client>;
let content: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  server = await testServer();
  content = await seed(server);
  admin = client(server);
  await admin.json('POST', '/api/setup', { name: 'Finn', password: PASSWORD });
  await admin.json('POST', '/api/auth/login', {
    name: 'Finn',
    password: PASSWORD,
  });
  await admin.json('POST', '/api/admin/users', {
    name: 'Kind',
    password: PASSWORD,
    maxAge: 6,
  });
  kid = client(server);
  await kid.json('POST', '/api/auth/login', {
    name: 'Kind',
    password: PASSWORD,
  });
});
afterAll(() => server.close());

const titles = async (query: string, who = admin) =>
  (await who.json<Page<CardItem>>('GET', `/api/items?${query}`)).items.map(
    (item) => item.title,
  );
const movie = (index: number) => content.movies[index]?.item.id ?? '';
const userId = () => server.ctx.store.users.getByName('Finn')?.id ?? '';

describe('Filter', () => {
  it('unterscheidet gesehen, angefangen und ungesehen', async () => {
    const { watching } = server.ctx.store;
    watching.setPlayed(userId(), movie(0), true);
    watching.saveProgress({
      userId: userId(),
      itemId: movie(1),
      positionMs: 600_000,
      durationMs: 3_000_000,
      final: true,
    });
    watching.setPlayed(userId(), content.episodes[0]?.item.id ?? '', true);

    expect(await titles('type=movie&status=watched')).toEqual(['Nachtzug']);
    expect(await titles('type=movie&status=inprogress')).toEqual([
      'Sommerhaus',
    ]);
    expect(await titles('type=movie&status=unwatched')).not.toContain(
      'Nachtzug',
    );
    expect(await titles('type=series&status=inprogress')).toEqual([
      'Hafenkante',
    ]);
  });

  it('verbindet Person, Genre, Jahrzehnt, Auflösung und Tonsprache', async () => {
    const options = await admin.json<FilterOptions>(
      'GET',
      '/api/filters?type=movie',
    );
    const genre = options.genres[0]?.id ?? '';
    const person = server.ctx.store.items.findPersonByName('Ben Roth')?.id;
    const base = `type=movie&genre=${genre}&decade=2000&person=${person ?? ''}`;
    expect(await titles(base)).toEqual(['Lange Nacht', 'Sommerhaus']);
    expect(await titles(`${base}&resolution=sd&hdr=false`)).toHaveLength(2);
    expect(await titles(`${base}&resolution=uhd`)).toEqual([]);
    expect(await titles('type=series&resolution=sd')).toEqual(['Hafenkante']);

    const { files } = server.ctx.store;
    const file = content.movies[3]?.file.id ?? '';
    const probed = files.get(file);
    if (!probed) throw new Error('Datei fehlt');
    server.ctx.store.transaction(() => {
      files.saveProbe(file, {
        ...probed,
        tags: {},
        streams: probed.streams.map((s) =>
          s.type === 'audio' ? { ...s, language: 'fre' } : s,
        ),
      });
    });
    expect(await titles(`${base}&audio=fre`)).toEqual(['Lange Nacht']);
    const after = await admin.json<FilterOptions>(
      'GET',
      `/api/filters?type=movie&person=${person ?? ''}`,
    );
    expect(after.audioLanguages).toContain('fre');
    expect(after.person?.name).toBe('Ben Roth');
  });

  it('speichert Filter je Konto', async () => {
    const body = { page: 'movie', name: 'Offen', rules: { status: 'watched' } };
    const saved = await admin.json<SavedFilter[]>(
      'POST',
      '/api/filters/saved',
      body,
    );
    expect(saved).toMatchObject([{ name: 'Offen', rules: body.rules }]);
    expect(await kid.json('GET', '/api/filters/saved?page=movie')).toEqual([]);
    const url = `/api/filters/saved/${saved[0]?.id ?? ''}`;
    expect((await kid.call('DELETE', url)).statusCode).toBe(404);
    await admin.json('DELETE', url);
    const empty = await admin.call('POST', '/api/filters/saved', {
      ...body,
      rules: {},
    });
    expect(empty.statusCode).toBe(400);
  });
});

describe('Schlaue Sammlungen', () => {
  let id = '';
  const create = async (title: string, rules: FilterRules) =>
    (
      await admin.json<{ id: string }>('POST', '/api/collections', {
        title,
        rules,
      })
    ).id;
  const collections = async (who = admin) =>
    (await who.json<Page<CardItem>>('GET', '/api/items?type=collection')).items;

  it('berechnet den Inhalt je Konto mit Altersgrenze', async () => {
    id = await create('Nuller', { decade: 2000, type: 'movie' });
    expect(await titles(`collection=${id}`)).toHaveLength(4);
    expect(await titles(`collection=${id}`, kid)).toEqual(['Kinderfest']);
    expect(await collections()).toMatchObject([
      { id, smart: true, childCount: 4 },
    ]);
    expect(await collections(kid)).toMatchObject([{ id, childCount: 1 }]);
    await kid.json('GET', `/api/items/${id}`);

    const hidden = await create('Gesehenes', { status: 'watched' });
    expect((await collections(kid)).map((c) => c.id)).toEqual([id]);
    expect((await kid.call('GET', `/api/items/${hidden}`)).statusCode).toBe(
      404,
    );
  });

  it('achtet auf freigegebene Bibliotheken', async () => {
    const viewer = {
      userId: userId(),
      maxAge: null,
      libraryIds: [content.shows.id],
    };
    const { items } = server.ctx.store;
    expect(items.getListed(id, viewer)).toBeUndefined();
    expect(items.list({ collectionId: id }, viewer)).toEqual([]);
  });

  it('erscheint in Jellyfin-Apps als BoxSet', async () => {
    const login = await server.app.inject({
      method: 'POST',
      url: '/Users/AuthenticateByName',
      headers: {
        authorization:
          'MediaBrowser Client="Test", Device="T", DeviceId="t1", Version="1"',
      },
      payload: { Username: 'Kind', Pw: PASSWORD },
    });
    const headers = {
      'x-emby-token': login.json<{ AccessToken: string }>().AccessToken,
    };
    const get = async (url: string) =>
      (await server.app.inject({ url, headers })).json<{
        Items: { Id: string; Name: string; Type: string }[];
      }>().Items;
    expect(
      await get('/Items?includeItemTypes=BoxSet&recursive=true'),
    ).toMatchObject([{ Id: id, Type: 'BoxSet', ChildCount: 1 }]);
    expect((await get(`/Items?parentId=${id}`)).map((i) => i.Name)).toEqual([
      'Kinderfest',
    ]);
  });

  it('lässt sich nicht von Hand füllen', async () => {
    const add = await admin.call('PATCH', `/api/collections/${id}`, {
      add: [movie(0)],
    });
    expect(add.statusCode).toBe(400);
    await admin.json('PATCH', `/api/collections/${id}`, {
      rules: { decade: 1990 },
    });
    expect(await titles(`collection=${id}`)).toEqual([]);
    server.ctx.store.items.pruneEmpty();
    expect(server.ctx.store.items.get(id)).toBeDefined();
  });
});
