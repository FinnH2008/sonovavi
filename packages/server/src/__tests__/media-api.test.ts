import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  loadConfig,
  type FileResult,
  type MediaPage,
  type PlaylistSummary,
  type RenamePlan,
  type TrashEntry,
} from '@sonovavi/core';
import { client, testServer, type TestServer } from './api-helpers.js';
import { fakeSource, log, tools, video } from './scan-helpers.js';
import { EVERYTHING } from '../scan/sync.js';
import { moveFile } from '../media/move.js';
import { createLibrary } from '../scan/scanner.js';

let server: TestServer;
let admin: ReturnType<typeof client>;
let clip: Buffer;
let films: { id: string; root: string };
let shows: { id: string; root: string };

const BASE = '/api/admin/media';
const store = () => server.ctx.store;

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  const source = path.join(server.root, 'clip.mp4');
  await video(source);
  clip = await fs.readFile(source);
});
afterAll(() => server.close());

/** Jeder Test bekommt frische Ordner und einen echten Scanner. */
let scanner: ReturnType<typeof createLibrary>;
let round = 0;
beforeEach(async () => {
  round += 1;
  const make = async (name: string, kind: 'movies' | 'shows') => {
    const root = path.join(await fs.realpath(server.media), `${name}${round}`);
    await fs.mkdir(root);
    const library = store().libraries.create({ name, kind, paths: [root] });
    return { id: library.id, root };
  };
  films = await make('filme', 'movies');
  shows = await make('serien', 'shows');
  scanner = createLibrary({
    store: store(),
    tools,
    log,
    paths: server.ctx.paths,
    events: server.ctx.events,
    images: server.ctx.images,
    metadata: fakeSource(),
    config: loadConfig({
      ANALYSIS_ENABLED: 'false',
      SCAN_INTERVAL_MINUTES: '0',
    }),
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await scanner.stop();
  for (const library of store().libraries.list()) {
    store().libraries.remove(library.id);
  }
  store().items.pruneEmpty();
});

async function put(file: string, content: Buffer | string = clip) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
}
const read = (file: string) => fs.readFile(file, 'utf8').catch(() => undefined);
const there = (file: string) =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );
const fileAt = (file: string) => {
  const found = store().files.getByPath(file);
  if (!found) throw new Error(`Nicht eingelesen: ${file}`);
  return found;
};
const itemCount = () =>
  store().items.list(
    { types: ['movie', 'episode'], includeEmpty: true },
    EVERYTHING,
  ).length;
const adminId = () => store().users.list()[0]?.id ?? '';

const renamePlans = (fileIds: string[]) =>
  admin.json<RenamePlan[]>('POST', `${BASE}/rename/preview`, { fileIds });
const trashIt = (...fileIds: string[]) =>
  admin.json<FileResult[]>('POST', `${BASE}/trash`, { fileIds });
const bin = () => admin.json<TrashEntry[]>('GET', `${BASE}/trash`);
const uploadUrl = (target: string, root = films.root) =>
  `${BASE}/upload?${new URLSearchParams({ library: films.id, root, path: target })}`;
const send = (url: string, body: Buffer) =>
  admin.call('PUT', url, body as unknown as string, {
    'content-type': 'application/octet-stream',
  });

/** Sehstand und Wiedergabeliste, die jede Verschiebung überstehen müssen. */
async function mark(itemId: string) {
  store().watching.setPlayed(adminId(), itemId, true);
  return admin.json<PlaylistSummary>('POST', '/api/playlists', {
    name: 'Abend',
    itemIds: [itemId],
  });
}
async function expectKept(itemId: string, playlist: PlaylistSummary) {
  expect(store().watching.get(adminId(), itemId)?.played).toBe(1);
  expect(
    await admin.json('GET', `/api/playlists/${playlist.id}`),
  ).toMatchObject({ entries: [{ item: { id: itemId } }] });
}

describe('Zugriff', () => {
  it('ist nur der Verwaltung erlaubt und prüft die Herkunft', async () => {
    store().users.create({
      name: `Gast${round}`,
      passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    });
    const guest = client(server);
    await guest.json('POST', '/api/auth/login', {
      name: `Gast${round}`,
      password: 'geheim123',
    });
    const calls = [
      ['GET', BASE],
      ['POST', `${BASE}/bulk`],
      ['POST', `${BASE}/merge`],
      ['POST', `${BASE}/split`],
      ['POST', `${BASE}/rename/preview`],
      ['POST', `${BASE}/rename`],
      ['POST', `${BASE}/trash`],
      ['GET', `${BASE}/trash`],
      ['POST', `${BASE}/trash/restore`],
      ['DELETE', `${BASE}/trash`],
      ['PUT', uploadUrl('x.mp4')],
    ] as const;
    for (const [method, url] of calls) {
      expect((await guest.call(method, url, {})).statusCode, url).toBe(403);
      expect((await client(server).call(method, url, {})).statusCode).toBe(401);
    }
    const foreign = await admin.call('PUT', uploadUrl('x.mp4'), 'x', {
      origin: 'http://boese.example',
    });
    expect(foreign.statusCode).toBe(403);
    expect(await there(path.join(films.root, 'x.mp4'))).toBe(false);
  });
});

describe('Pfadsicherheit', () => {
  it('fasst nichts außerhalb der Bibliothek an', async () => {
    const outside = await put(path.join(server.root, `fremd${round}.mp4`));
    const item = store().items.create({
      type: 'movie',
      title: 'Fremd',
      library_id: films.id,
    });
    const add = (file: string) =>
      store().files.create({
        itemId: item.id,
        path: file,
        size: 1,
        mtimeMs: 1,
      }).id;
    await put(path.join(films.root, '.geheim', 'a.mp4'));
    await fs.symlink(outside, path.join(films.root, 'link.mp4'));
    await fs.symlink(server.root, path.join(films.root, 'raus'));
    const ids = [
      add(outside),
      add(`${films.root}/../fremd${round}.mp4`),
      add(path.join(films.root, '.geheim', 'a.mp4')),
      add(path.join(films.root, 'link.mp4')),
      add(path.join(films.root, 'raus', `fremd${round}.mp4`)),
      add(path.join(films.root, 'a\nb.mp4')),
    ];
    const results = await trashIt(...ids);
    expect(results.map((r) => r.ok)).toEqual(ids.map(() => false));
    expect((await renamePlans(ids)).every((plan) => plan.problem)).toBe(true);
    expect(await there(outside)).toBe(true);
    expect(await bin()).toEqual([]);
  });

  it('lädt nur an erlaubte Stellen und nur Videos und Untertitel', async () => {
    await fs.symlink(server.root, path.join(films.root, 'raus'));
    for (const target of [
      '../x.mp4',
      '/tmp/x.mp4',
      'a/../../x.mp4',
      '.versteckt/x.mp4',
      '.sonovavi-papierkorb/x.mp4',
      'a//x.mp4',
      'a\u0001.mp4',
      'raus/x.mp4',
      'x.sh',
    ]) {
      const response = await send(uploadUrl(target), Buffer.from('x'));
      expect(response.statusCode, target).toBeGreaterThanOrEqual(400);
      expect(response.statusCode, target).toBeLessThan(500);
    }
    const wrongRoot = await send(uploadUrl('x.mp4', server.root), clip);
    expect(wrongRoot.statusCode).toBe(404);
    expect(await there(path.join(server.root, 'x.mp4'))).toBe(false);
    expect(await fs.readdir(films.root)).toEqual(['raus']);
  });

  it('benennt nur so um, wie der Server selbst plant', async () => {
    const source = await put(path.join(films.root, 'Nachtzug.2001.mp4'));
    await scanner.scan();
    const [plan] = await renamePlans([fileAt(source).id]);
    const results = await admin.json<FileResult[]>('POST', `${BASE}/rename`, {
      plans: [{ ...plan, to: path.join(server.root, 'x.mp4') }],
    });
    expect(results[0]).toMatchObject({ ok: false });
    expect(results[0]?.message).toContain('veraltet');
    expect(await there(source)).toBe(true);
  });
});

describe('Umbenennen', () => {
  it('nimmt Begleiter mit, fremde nicht, und behält den Titel', async () => {
    const dir = path.join(films.root, 'nachtzug.2001.1080p');
    const source = await put(path.join(dir, 'nachtzug.2001.1080p.mp4'));
    const mine = [
      'nachtzug.2001.1080p.de.srt',
      'nachtzug.2001.1080p.nfo',
      'nachtzug.2001.1080p-poster.jpg',
      'Subs/nachtzug.2001.1080p.en.srt',
    ];
    for (const name of mine) await put(path.join(dir, name), name);
    const other = await put(path.join(dir, 'nachtzug.2001.1080p.Teaser.mp4'));
    const theirs = await put(
      path.join(dir, 'nachtzug.2001.1080p.Teaser.srt'),
      'fremd',
    );
    await scanner.scan();
    const file = fileAt(source);
    const playlist = await mark(file.itemId);
    const [plan] = await renamePlans([file.id]);
    expect(plan).not.toHaveProperty('problem');
    expect(plan?.to.startsWith(path.join(films.root, 'nachtzug (2001)'))).toBe(
      true,
    );
    expect(
      await admin.json('POST', `${BASE}/rename`, { plans: [plan] }),
    ).toEqual([{ fileId: file.id, ok: true }]);

    const stem = plan?.to.slice(0, -4) ?? '';
    const folder = path.dirname(stem);
    expect(await read(`${stem}.de.srt`)).toBe(mine[0]);
    expect(await read(`${stem}.nfo`)).toBe(mine[1]);
    expect(await read(`${stem}-poster.jpg`)).toBe(mine[2]);
    expect(
      await read(path.join(folder, 'Subs', `${path.basename(stem)}.en.srt`)),
    ).toBe(mine[3]);
    expect(await there(other)).toBe(true);
    expect(await read(theirs)).toBe('fremd');

    const count = itemCount();
    await scanner.scan();
    expect(itemCount()).toBe(count);
    expect(fileAt(plan?.to ?? '').itemId).toBe(file.itemId);
    await expectKept(file.itemId, playlist);
  });

  it('ordnet Folgen in Serien- und Staffelordner', async () => {
    const source = await put(
      path.join(shows.root, 'Hafen', 'hafen.s01e02.mp4'),
    );
    await scanner.scan();
    const file = fileAt(source);
    const series = store().items.get(file.itemId)?.series_id;
    const [plan] = await renamePlans([file.id]);
    expect(plan?.to).toBe(
      path.join(shows.root, 'Hafen', 'Season 01', 'Hafen - S01E02.mp4'),
    );
    await admin.json('POST', `${BASE}/rename`, { plans: [plan] });
    await put(
      path.join(shows.root, 'Hafen', 'Season 01', 'Hafen - S01E03.mp4'),
    );
    await scanner.scan();
    expect(fileAt(plan?.to ?? '').itemId).toBe(file.itemId);
    const episodes = store().items.list({ types: ['episode'] }, EVERYTHING);
    expect(new Set(episodes.map((e) => e.series_id))).toEqual(
      new Set([series]),
    );
  });

  it('überschreibt nie', async () => {
    const source = await put(path.join(films.root, 'Nachtzug.2001.mp4'));
    await scanner.scan();
    const id = fileAt(source).id;
    const [plan] = await renamePlans([id]);
    await put(plan?.to ?? '', 'belegt');
    const [result] = await admin.json<FileResult[]>('POST', `${BASE}/rename`, {
      plans: [plan],
    });
    expect(result?.ok).toBe(false);
    expect(await read(plan?.to ?? '')).toBe('belegt');
    expect(await there(source)).toBe(true);
    await expect(moveFile(source, plan?.to ?? '')).rejects.toThrow('schon');
    expect(await read(plan?.to ?? '')).toBe('belegt');
  });

  it('macht alles rückgängig, wenn ein Begleiter nicht mitkommt', async () => {
    const source = await put(path.join(films.root, 'Nachtzug.2001.mp4'));
    const sub = await put(path.join(films.root, 'Nachtzug.2001.srt'), 'neu');
    await scanner.scan();
    const [plan] = await renamePlans([fileAt(source).id]);
    const blocked = `${plan?.to.slice(0, -4)}.srt`;
    await put(blocked, 'alt');
    const [result] = await admin.json<FileResult[]>('POST', `${BASE}/rename`, {
      plans: [plan],
    });
    expect(result?.ok).toBe(false);
    expect([await read(blocked), await read(sub)]).toEqual(['alt', 'neu']);
    expect(await there(source)).toBe(true);
    expect(await there(plan?.to ?? '')).toBe(false);
  });

  it('kopiert über Dateisystemgrenzen, prüft und entfernt erst dann', async () => {
    const source = await put(path.join(films.root, 'a.mp4'), 'inhalt');
    vi.spyOn(fs, 'link').mockRejectedValue(
      Object.assign(new Error('EXDEV'), { code: 'EXDEV' }),
    );
    const target = path.join(films.root, 'b.mp4');
    const { mtimeMs } = await fs.stat(source);
    await moveFile(source, target);
    expect(await read(target)).toBe('inhalt');
    expect(Math.abs((await fs.stat(target)).mtimeMs - mtimeMs)).toBeLessThan(2);
    expect(await there(source)).toBe(false);
    await put(source, 'anderes');
    await expect(moveFile(source, target)).rejects.toThrow('schon');
    expect([await read(source), await read(target)]).toEqual([
      'anderes',
      'inhalt',
    ]);
  });
});

describe('Nur lesend eingehängt', () => {
  it('meldet es deutlich und lässt alles, wie es war', async () => {
    const source = await put(path.join(films.root, 'Nachtzug.2001.mp4'));
    await scanner.scan();
    const id = fileAt(source).id;
    const access = fs.access.bind(fs);
    vi.spyOn(fs, 'access').mockImplementation((target, mode) =>
      String(target).startsWith(films.root)
        ? Promise.reject(Object.assign(new Error('EROFS'), { code: 'EROFS' }))
        : access(target, mode),
    );
    const list = await admin.json<MediaPage>(
      'GET',
      `${BASE}?library=${films.id}`,
    );
    expect(list.rows.map((r) => r.writable)).toEqual([false]);
    expect(list.roots.find((r) => r.path === films.root)?.writable).toBe(false);
    const [result] = await trashIt(id);
    expect(result).toMatchObject({ ok: false });
    expect(result?.message).toContain('nur lesend');
    expect((await renamePlans([id]))[0]?.problem).toContain('nur lesend');
    const response = await send(uploadUrl('neu.mp4'), clip);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'readonly' } });
    expect(await fs.readdir(films.root)).toEqual(['Nachtzug.2001.mp4']);
  });
});

describe('Papierkorb', () => {
  it('verschiebt versteckt, der Scan übersieht ihn, Wiederherstellen behält alles', async () => {
    const source = await put(path.join(films.root, 'Nachtzug', 'Nachtzug.mp4'));
    const sub = await put(
      path.join(films.root, 'Nachtzug', 'Nachtzug.de.srt'),
      'text',
    );
    await scanner.scan();
    const file = fileAt(source);
    const playlist = await mark(file.itemId);
    const count = itemCount();
    expect(await trashIt(file.id)).toEqual([{ fileId: file.id, ok: true }]);
    expect([await there(source), await there(sub)]).toEqual([false, false]);
    const [entry] = await bin();
    expect(entry).toMatchObject({ originalPath: source, size: clip.length });
    const kept = path.join(
      films.root,
      '.sonovavi-papierkorb',
      entry?.id ?? '',
      'Nachtzug',
      'Nachtzug.mp4',
    );
    expect(await there(kept)).toBe(true);

    await put(path.join(films.root, 'Anderer (2000).mp4'), clip);
    await scanner.scan();
    expect(itemCount()).toBe(count + 1);
    expect(store().files.get(file.id)).toBeUndefined();
    const list = await admin.json<MediaPage>(
      'GET',
      `${BASE}?library=${films.id}`,
    );
    expect(list.total).toBe(1);

    await put(source, 'neu da');
    const restore = () =>
      admin.json<FileResult[]>('POST', `${BASE}/trash/restore`, {
        ids: [entry?.id],
      });
    expect((await restore())[0]?.ok).toBe(false);
    expect(await read(source)).toBe('neu da');
    await fs.unlink(source);
    expect(await restore()).toEqual([{ fileId: file.id, ok: true }]);
    expect(await read(sub)).toBe('text');
    expect(fileAt(source).id).toBe(file.id);
    await scanner.scan();
    expect(fileAt(source).itemId).toBe(file.itemId);
    await expectKept(file.itemId, playlist);
    expect(await bin()).toEqual([]);
  });

  it('löscht endgültig nur, was im Papierkorb liegt', async () => {
    const source = await put(path.join(films.root, 'Nachtzug.mp4'));
    const neighbour = await put(path.join(films.root, 'Sommer.txt'), 'bleibt');
    await scanner.scan();
    const file = fileAt(source);
    await trashIt(file.id);
    const [entry] = store().media.trashList();
    if (!entry) throw new Error('Eintrag fehlt');
    const empty = () => admin.json<FileResult[]>('DELETE', `${BASE}/trash`, {});

    // Ein manipulierter Eintrag zeigt aus dem Papierkorb hinaus.
    store().media.removeTrash(entry.id);
    store().media.trash({
      ...entry,
      moves: JSON.stringify([{ from: source, to: neighbour }]),
    });
    expect((await empty())[0]?.ok).toBe(false);
    expect(await read(neighbour)).toBe('bleibt');

    store().media.removeTrash(entry.id);
    store().media.trash(entry);
    expect((await empty())[0]?.ok).toBe(true);
    expect(await fs.readdir(films.root)).toEqual(['Sommer.txt']);
    expect(store().items.get(file.itemId)).toBeUndefined();
  });
});

describe('Hochladen', () => {
  it('legt die Datei an, ohne je zu überschreiben', async () => {
    const response = await send(uploadUrl('Neu (2020)/Neu (2020).mp4'), clip);
    expect(response.statusCode, response.body).toBe(200);
    const target = path.join(films.root, 'Neu (2020)', 'Neu (2020).mp4');
    expect(response.json()).toEqual({ path: target });
    expect(await fs.readFile(target)).toEqual(clip);
    const again = await send(
      uploadUrl('Neu (2020)/Neu (2020).mp4'),
      Buffer.from('x'),
    );
    expect(again.statusCode).toBe(409);
    expect(await fs.readFile(target)).toEqual(clip);
    expect(await fs.readdir(path.dirname(target))).toHaveLength(1);
  });

  it('achtet auf den freien Platz', async () => {
    const real = await fs.statfs(films.root);
    vi.spyOn(fs, 'statfs').mockResolvedValue({ ...real, bavail: 0 });
    const response = await send(uploadUrl('neu/x.mp4'), clip);
    expect(response.statusCode).toBe(413);
    expect(await fs.readdir(films.root)).toEqual([]);
  });

  it('räumt die Teildatei nach einem Abbruch weg', async () => {
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const address = server.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const login = await admin.call('POST', '/api/auth/login', {
      name: 'Chefin',
      password: 'geheim123',
    });
    const request = http.request({
      port,
      host: '127.0.0.1',
      method: 'PUT',
      path: uploadUrl('halb.mp4'),
      headers: {
        'content-length': 1_000_000,
        cookie: login.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      },
    });
    request.on('error', () => undefined);
    request.write(Buffer.alloc(1000));
    await vi.waitFor(async () =>
      expect(await fs.readdir(films.root)).toHaveLength(1),
    );
    expect((await fs.readdir(films.root))[0]).toMatch(/^\..*\.part$/);
    request.destroy();
    await vi.waitFor(async () =>
      expect(await fs.readdir(films.root)).toEqual([]),
    );
  });
});

describe('Liste, Sammelbearbeitung und Fassungen', () => {
  it('filtert die Ansichten', async () => {
    await put(path.join(films.root, 'A (2000)', 'A (2000) - 720p.mp4'));
    await put(path.join(films.root, 'A (2000)', 'A (2000) - 1080p.mp4'));
    const gone = await put(path.join(films.root, 'B.mp4'), 'x');
    await put(path.join(films.root, 'C.mp4'), 'yy');
    await scanner.scan();
    await fs.unlink(gone);
    await scanner.scan();
    store().items.patch(fileAt(path.join(films.root, 'C.mp4')).itemId, {
      match_state: 'unmatched',
    });
    const titles = async (query: string) =>
      (
        await admin.json<MediaPage>(
          'GET',
          `${BASE}?library=${films.id}&${query}`,
        )
      ).rows.map((row) => row.title);
    // Der Nachschlag im Scan setzt alles auf „unmatched“.
    expect(await titles('view=all')).toEqual(['A', 'A', 'B', 'C']);
    expect(await titles('view=duplicates')).toEqual(['A', 'A']);
    expect(await titles('view=missing')).toEqual(['B']);
    expect(await titles('view=unmatched')).toContain('C');
    expect(await titles('q=c.mp4')).toEqual(['C']);
    expect(await titles('q=%25')).toEqual([]);
    expect(await titles('sort=codec')).toHaveLength(4);
  });

  it('bearbeitet mehrere Titel und sperrt Geändertes', async () => {
    await put(path.join(films.root, 'A.mp4'));
    await scanner.scan();
    const id = fileAt(path.join(films.root, 'A.mp4')).itemId;
    store().items.setTags(id, 'genre', ['Drama', 'Krimi']);
    expect(
      await admin.json('POST', `${BASE}/bulk`, {
        itemIds: [id],
        patch: {
          addGenres: ['Western'],
          removeGenres: ['krimi'],
          ratingLabel: 'FSK 12',
          watched: true,
        },
      }),
    ).toEqual({ changed: 1 });
    expect(
      store()
        .items.tagsOf(id)
        .map((t) => t.name),
    ).toEqual(['Drama', 'Western']);
    const item = store().items.get(id);
    expect(item?.rating_age).toBe(12);
    expect(JSON.parse(item?.locked ?? '[]')).toEqual(['genres', 'ratingLabel']);
    expect(store().watching.get(adminId(), id)?.played).toBe(1);
  });

  it('legt zusammen und trennt ab, auch über neues Einlesen hinweg', async () => {
    const a = await put(path.join(films.root, 'Nachtzug.mp4'));
    const b = await put(path.join(films.root, 'Night Train.mp4'), `${clip}x`);
    await fs.writeFile(b, Buffer.concat([clip, Buffer.from('x')]));
    await scanner.scan();
    const [first, second] = [fileAt(a), fileAt(b)];
    const playlist = await mark(second.itemId);
    const response = await admin.call('POST', `${BASE}/merge`, {
      itemIds: [second.itemId],
      into: first.itemId,
    });
    expect(response.statusCode, response.body).toBe(204);
    await expectKept(first.itemId, playlist);
    // Auch von außen verschoben bleibt die Zuordnung bestehen.
    const moved = path.join(films.root, 'Neu', 'Night Train.mp4');
    await fs.mkdir(path.dirname(moved));
    await fs.rename(b, moved);
    await scanner.scan();
    expect(fileAt(moved).itemId).toBe(first.itemId);
    expect(store().items.get(second.itemId)).toBeUndefined();

    const { itemId } = await admin.json<{ itemId: string }>(
      'POST',
      `${BASE}/split`,
      { fileId: second.id },
    );
    await scanner.scan();
    expect(fileAt(moved).itemId).toBe(itemId);
    expect(fileAt(a).itemId).toBe(first.itemId);
    expect(store().items.get(itemId)?.title).toBe('Night Train');
    const again = await admin.call('POST', `${BASE}/split`, {
      fileId: second.id,
    });
    expect(again.statusCode).toBe(400);
  });
});
