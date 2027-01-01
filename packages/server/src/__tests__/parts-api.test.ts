import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiUser, ItemDetail, PlayTicket } from '@sonovavi/core';
import { probeFile } from '@sonovavi/media';
import {
  client,
  makeVideo,
  seed,
  testServer,
  type TestServer,
} from './api-helpers.js';

let server: TestServer;
let admin: ReturnType<typeof client>;
let kid: ReturnType<typeof client>;
let kidId = '';
let itemId = '';
let token = '';
const parts: string[] = [];

const capabilities = { h264: true, aac: true };

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  await seed(server);
  const { store } = server.ctx;
  const library = store.libraries.list()[0];
  itemId = store.items.create({
    type: 'movie',
    title: 'Zweiteiler',
    library_id: library?.id ?? '',
    match_state: 'matched',
  }).id;
  for (const part of [1, 2]) {
    const target = path.join(server.media, 'filme', `zwei-cd${part}.mp4`);
    await makeVideo(target, 4);
    const stat = await fs.stat(target);
    const file = store.files.create({
      itemId,
      path: target,
      size: stat.size,
      mtimeMs: Math.round(stat.mtimeMs),
      part,
    });
    store.files.saveProbe(file.id, await probeFile(server.ctx.tools, target));
    store.files.setSegment(file.id, 'intro', 1000, 2000, 'manual');
    parts.push(file.id);
  }
  kidId = store.users.create({
    name: 'Kind',
    passwordHash: await server.ctx.auth.hashSecret('geheim123'),
  }).id;
  kid = client(server);
  await kid.json('POST', '/api/auth/login', {
    name: 'Kind',
    password: 'geheim123',
  });
  token = server.ctx.auth.createSession({
    userId: kidId,
    kind: 'jellyfin',
    client: 'Test',
    deviceName: 'Test',
    deviceId: 'test',
    appVersion: '1',
    ip: null,
  }).token;
});
afterAll(() => server.close());

const play = (body: object = {}) =>
  kid.json<PlayTicket>('POST', `/api/play/${itemId}`, {
    capabilities,
    ...body,
  });
const progress = (ticket: PlayTicket, positionMs: number, end = 'progress') =>
  kid.json('POST', `/api/play/session/${ticket.sessionId}/${end}`, {
    positionMs,
  });
const state = () => server.ctx.store.watching.get(kidId, itemId);

describe('Filme in mehreren Teilen', () => {
  it('spielt beide Teile auf einer Zeitleiste', async () => {
    const first = await play({ startMs: 0 });
    const length = first.parts?.[0]?.durationMs ?? 0;
    expect(first).toMatchObject({ offsetMs: 0, startMs: 0 });
    expect(first.file.id).toBe(parts[0]);
    expect(first.parts?.map((p) => p.fileId)).toEqual(parts);
    expect(first.durationMs).toBeGreaterThan(7500);
    expect(first.segments.map((s) => s.startMs)).toEqual([1000, length + 1000]);

    const second = await play({ startMs: length + 1500, fileId: parts[0] });
    expect(second.file.id).toBe(parts[1]);
    expect(second).toMatchObject({ offsetMs: length, startMs: 1500 });

    const detail = await kid.json<ItemDetail>('GET', `/api/items/${itemId}`);
    expect(detail.timelineMs).toBe(first.durationMs);
  });

  it('merkt Stelle und Gesehen über den ganzen Film', async () => {
    const first = await play({ startMs: 0 });
    const length = first.parts?.[0]?.durationMs ?? 0;
    // Die erste Meldung ist der Beginn und merkt noch nichts.
    await progress(first, 0);
    await progress(first, length - 100);
    // Das Ende von Teil eins ist nicht das Ende des Films.
    expect(state()).toMatchObject({ played: 0, position_ms: length - 100 });

    const second = await play({ startMs: length });
    await progress(second, 0);
    await progress(second, 1000);
    expect(state()?.position_ms).toBe(length + 1000);
    const resumed = await play();
    expect(resumed.file.id).toBe(parts[1]);
    expect(resumed.startMs).toBe(1000);

    await progress(resumed, length - 50, 'stop');
    expect(state()).toMatchObject({ played: 1, position_ms: 0 });
  });
});

describe('Grenze je Konto', () => {
  const limit = (maxBitrate: number | null) =>
    admin.json<ApiUser>('PATCH', `/api/admin/users/${kidId}`, { maxBitrate });
  const jellyfin = (url: string) =>
    kid.call('GET', url, undefined, { 'x-emby-token': token });

  it('wirkt auf Web und Jellyfin, auch auf die Originaldatei', async () => {
    expect(
      (await jellyfin(`/Videos/${itemId}/stream?static=true`)).statusCode,
    ).toBe(200);
    // Die Testclips sind winzig; die Rate wird deshalb hochgesetzt.
    server.ctx.store.transaction(() => {
      for (const id of parts) {
        const file = server.ctx.store.files.get(id);
        if (!file) continue;
        server.ctx.store.files.saveProbe(id, {
          ...file,
          dynamicRange: 'SDR',
          bitrate: 9_000_000,
        } as never);
      }
    });
    expect((await limit(2_000_000)).maxBitrate).toBe(2_000_000);
    expect((await kid.call('GET', `/api/stream/${parts[0]}`)).statusCode).toBe(
      403,
    );
    expect(
      (await jellyfin(`/Videos/${itemId}/stream?static=true`)).statusCode,
    ).toBe(403);
    const ticket = await play({ startMs: 0 });
    expect(ticket.method).toBe('transcode');
    const info = await jellyfin(`/Items/${itemId}/PlaybackInfo`);
    expect(info.json()).toMatchObject({
      MediaSources: [{ SupportsDirectPlay: false }],
    });
    await limit(null);
    expect((await play({ startMs: 0 })).method).toBe('direct');
  });
});
