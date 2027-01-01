import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HomeData, ItemDetail } from '@sonovavi/core';
import { mergeRows, orderRows } from '../api/home.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim-genug-123';

let server: TestServer;
let admin: ReturnType<typeof client>;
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
});
afterAll(() => server.close());

const userId = () => server.ctx.store.users.getByName('Finn')?.id ?? '';
const home = () => admin.json<HomeData>('GET', '/api/home');
const continuing = async () =>
  (await home()).shelves
    .find((shelf) => shelf.id === 'continue')
    ?.items.map((item) => item.id) ?? [];
const play = (itemId: string, positionMs: number) =>
  server.ctx.store.watching.saveProgress({
    userId: userId(),
    itemId,
    positionMs,
    durationMs: 3_000_000,
    final: true,
  });

const row = (id: string, hidden = false) => ({ id, hidden });

describe('Reihen der Startseite', () => {
  it('stellt Unbekanntes hinten an und behält Abwesendes', () => {
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    expect(
      ids(orderRows([row('a'), row('b'), row('c')], [row('c'), row('a')])),
    ).toEqual(['c', 'a', 'b']);
    expect(
      ids(mergeRows([row('a'), row('x'), row('b')], [row('b'), row('a')])),
    ).toEqual(['b', 'a', 'x']);
  });

  it('speichert Reihenfolge und Ausgeblendetes je Konto', async () => {
    const before = await home();
    expect(before.rows.map((r) => r.id)).toContain('continue');
    const wanted = [...before.rows]
      .reverse()
      .map((r) => row(r.id, r.id === 'new'));
    await admin.json('PUT', '/api/home/layout', { rows: wanted });
    const after = await home();
    expect(after.rows.map((r) => r.id)).toEqual(wanted.map((r) => r.id));
    expect(after.rows.find((r) => r.id === 'new')?.hidden).toBe(true);
    expect(after.shelves.map((s) => s.id)).not.toContain('new');

    await admin.json('DELETE', '/api/home/layout');
    expect((await home()).rows).toEqual(before.rows);
  });

  it('weist doppelte Reihen ab', async () => {
    const response = await admin.call('PUT', '/api/home/layout', {
      rows: [row('new'), row('new')],
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('Aus Weiterschauen entfernen', () => {
  it('behält die Stelle und zeigt den Film nach dem Abspielen wieder', async () => {
    const id = content.movies[0]?.item.id ?? '';
    play(id, 600_000);
    expect(await continuing()).toContain(id);

    await admin.json('DELETE', `/api/items/${id}/continue`);
    expect(await continuing()).not.toContain(id);
    const detail = await admin.json<ItemDetail>('GET', `/api/items/${id}`);
    expect(detail.positionMs).toBe(600_000);
    expect(detail.played).toBe(false);

    play(id, 700_000);
    expect(await continuing()).toContain(id);
  });

  it('nimmt auch den Vorschlag der nächsten Folge heraus', async () => {
    const [first, second] = content.episodes.map((e) => e.item.id);
    if (!first || !second) throw new Error('Folgen fehlen');
    const { watching } = server.ctx.store;
    watching.setPlayed(userId(), first, true);
    expect(await continuing()).toContain(second);

    await admin.json('DELETE', `/api/items/${second}/continue`);
    expect(await continuing()).not.toContain(second);
    expect(watching.nextUp(userId(), 10)).toEqual([]);
    // Auf der Serienseite geht es trotzdem weiter.
    expect(watching.nextUp(userId(), 1, content.series.id)[0]?.id).toBe(second);

    play(first, 500_000);
    play(first, 3_000_000);
    expect(await continuing()).toContain(second);
  });
});
