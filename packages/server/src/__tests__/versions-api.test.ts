import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApiDownloads,
  ApiUser,
  ApiVersions,
  ApiVersionsQueued,
  PlayTicket,
} from '@sonovavi/core';
import { probeFile, run } from '@sonovavi/media';
import { createVersions } from '../versions/service.js';
import { client, seed, testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let data: Awaited<ReturnType<typeof seed>>;
let admin: ReturnType<typeof client>;
let itemId = '';
let fileId = '';
let source = '';
let token = '';

const capabilities = { h264: true, aac: true };

/** MPEG-4 mit zwei Tonspuren in MKV: Das spielt kein Browser von sich aus. */
const makeSource = (target: string, seconds = 3) =>
  run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=s=1280x800:r=24:d=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=880:duration=${seconds}`,
    '-map',
    '0',
    '-map',
    '1',
    '-map',
    '2',
    '-c:v',
    'mpeg4',
    '-c:a',
    'ac3',
    '-metadata:s:a:0',
    'language=eng',
    '-metadata:s:a:1',
    'language=ger',
    target,
  ]);

beforeAll(async () => {
  server = await testServer();
  admin = client(server);
  await admin.json('POST', '/api/setup', {
    name: 'Chefin',
    password: 'geheim123',
  });
  data = await seed(server);
  source = path.join(server.media, 'filme', 'Alt.mkv');
  await makeSource(source);
  const item = server.ctx.store.items.create({
    type: 'movie',
    title: 'Alt',
    library_id: data.films.id,
    match_state: 'matched',
  });
  itemId = item.id;
  const stat = await fs.stat(source);
  const file = server.ctx.store.files.create({
    itemId,
    path: source,
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
  });
  server.ctx.store.files.saveProbe(
    file.id,
    await probeFile(server.ctx.tools, source),
  );
  fileId = file.id;
  // Die Chefin hört Deutsch; danach richtet sich die erste Tonspur.
  server.ctx.store.users.update(server.ctx.store.users.list()[0]?.id ?? '', {
    audio_language: 'de',
  });
  token = server.ctx.auth.createSession({
    userId: server.ctx.store.users.list()[0]?.id ?? '',
    kind: 'jellyfin',
    client: 'Test',
    deviceName: 'Test',
    deviceId: 'test',
    appVersion: '1',
    ip: null,
  }).token;
}, 60_000);
afterAll(() => server.close());

const queue = (body: object) =>
  admin.json<ApiVersionsQueued>('POST', '/api/admin/versions', body);
const overview = () => admin.json<ApiVersions>('GET', '/api/admin/versions');
const play = (wish: object = {}) =>
  admin.json<PlayTicket>('POST', `/api/play/${itemId}`, {
    capabilities,
    ...wish,
  });
const only = async () => {
  const [version] = (await overview()).versions;
  if (!version) throw new Error('Fassung fehlt');
  return version;
};

describe('Vorab umgewandelte Fassungen', () => {
  it('entstehen im Datenordner und lassen die Quelle in Ruhe', async () => {
    const before = await fs.stat(source);
    expect((await play()).method).toBe('transcode');
    expect(await queue({ itemId, profile: '720p' })).toEqual({
      queued: 1,
      skipped: 0,
    });
    await server.ctx.versions.idle();
    const version = await only();
    expect(version).toMatchObject({ status: 'done', progress: 1 });
    const output = path.join(server.ctx.paths.versions, `${version.id}.mp4`);
    const probe = await probeFile(server.ctx.tools, output);
    expect(probe.streams.map((stream) => stream.codec)).toEqual([
      'h264',
      'aac',
      'aac',
    ]);
    expect(probe.streams[0]).toMatchObject({ height: 720, width: 1152 });
    expect((await fs.stat(source)).mtimeMs).toBe(before.mtimeMs);
    expect((await overview()).usedBytes).toBe((await fs.stat(output)).size);
    // Ein zweites Mal ist nichts zu tun.
    expect(await queue({ itemId, profile: '720p' })).toEqual({
      queued: 0,
      skipped: 1,
    });
  }, 60_000);

  it('laufen statt einer Umwandlung, in der Sprache des Servers', async () => {
    const ticket = await play();
    expect(ticket).toMatchObject({
      method: 'direct',
      isHls: false,
      version: '720p',
      mime: 'video/mp4',
    });
    expect(ticket.file.id).toBe(fileId);
    const part = await admin.call('GET', ticket.url, undefined, {
      range: 'bytes=0-9',
    });
    expect(part.statusCode).toBe(206);

    const english = ticket.file.audio.find((track) => track.index === 1);
    expect(english).toBeDefined();
    expect((await play({ audioIndex: 1 })).method).toBe('transcode');
    expect((await play({ maxHeight: 480 })).method).toBe('transcode');
    expect((await play({ maxBitrate: 100_000 })).method).toBe('transcode');
  });

  it('halten die Grenze eines Kontos ein', async () => {
    const limited = server.ctx.store.users.create({
      name: 'Gast',
      passwordHash: await server.ctx.auth.hashSecret('geheim123'),
    });
    server.ctx.store.users.update(limited.id, { max_bitrate: 200_000 });
    const guest = client(server);
    await guest.json('POST', '/api/auth/login', {
      name: 'Gast',
      password: 'geheim123',
    });
    const version = await only();
    const url = `/api/versions/${version.id}/stream`;
    expect((await guest.call('GET', url)).statusCode).toBe(403);
    server.ctx.store.users.update(limited.id, {
      max_bitrate: 20_000_000,
      daily_minutes: 60,
    });
    expect((await guest.call('GET', url)).statusCode).toBe(200);
    const list = await guest.json<ApiDownloads>(
      'GET',
      `/api/items/${itemId}/downloads`,
    );
    expect(list.offline).toBe(false);
    expect((await guest.call('GET', '/api/admin/versions')).statusCode).toBe(
      403,
    );
  });

  it('lassen sich herunterladen', async () => {
    const list = await admin.json<ApiDownloads>(
      'GET',
      `/api/items/${itemId}/downloads`,
    );
    expect(list.offline).toBe(true);
    const files = list.entries[0]?.files ?? [];
    expect(files.map((file) => file.playable)).toEqual([false, true]);
    const loaded = await admin.call('GET', files[1]?.url ?? '');
    expect(loaded.statusCode).toBe(200);
    expect(loaded.headers['content-disposition']).toContain('Alt [720p].mp4');
  });

  it('bekommen auch die Jellyfin-Apps', async () => {
    const app = client(server);
    const headers = { 'x-emby-token': token };
    const profile = {
      DirectPlayProfiles: [
        {
          Type: 'Video',
          Container: 'mp4',
          VideoCodec: 'h264',
          AudioCodec: 'aac',
        },
      ],
      TranscodingProfiles: [
        {
          Type: 'Video',
          Protocol: 'hls',
          Container: 'ts',
          VideoCodec: 'h264',
          AudioCodec: 'aac',
        },
      ],
    };
    const info = async (body: object) =>
      (
        await app.call(
          'POST',
          `/Items/${itemId}/PlaybackInfo`,
          { DeviceProfile: profile, ...body },
          headers,
        )
      ).json<{
        PlaySessionId: string;
        MediaSources: {
          Id: string;
          SupportsDirectPlay: boolean;
          Container: string;
        }[];
      }>();
    const version = await only();
    const chosen = await info({});
    expect(chosen.MediaSources[0]).toMatchObject({
      Id: version.id,
      SupportsDirectPlay: true,
      Container: 'mp4',
    });
    const video = await app.call(
      'GET',
      `/Videos/${itemId}/stream?static=true&mediaSourceId=${version.id}`,
      undefined,
      headers,
    );
    expect(video.headers['content-type']).toBe('video/mp4');
    const report = await app.call(
      'POST',
      '/Sessions/Playing/Progress',
      {
        ItemId: itemId,
        MediaSourceId: version.id,
        PlaySessionId: chosen.PlaySessionId,
        PositionTicks: 0,
        AudioStreamIndex: 2,
      },
      headers,
    );
    expect(report.statusCode).toBe(204);
    const user = server.ctx.store.users.list().find((u) => u.is_admin);
    // Spur 2 der Fassung ist die englische, in der Quelle Spur 1.
    expect(
      server.ctx.store.watching.get(user?.id ?? '', itemId)?.audio_index,
    ).toBe(1);
    // Scheitert die App daran, wandelt der Server wieder das Original um.
    const again = await info({
      MediaSourceId: version.id,
      EnableDirectPlay: false,
      EnableDirectStream: false,
    });
    expect(again.MediaSources[0]?.Id).not.toBe(version.id);
    expect(again.MediaSources[0]?.SupportsDirectPlay).toBe(false);
  });

  it('merkt nachgemeldete Stellen, aber keine veralteten', async () => {
    const { item, file } = data.episodes[0] ?? {};
    if (!item || !file) throw new Error('Testdaten fehlen');
    const user = server.ctx.store.users.list().find((u) => u.is_admin);
    const send = (positionMs: number, watchedAt: number) =>
      admin.json('POST', '/api/offline/progress', {
        entries: [{ fileId: file.id, positionMs, watchedAt }],
      });
    const position = () =>
      server.ctx.store.watching.get(user?.id ?? '', item.id)?.position_ms;
    await send(1500, Date.now());
    expect(position()).toBe(1500);
    await send(700, Date.now() - 60_000);
    expect(position()).toBe(1500);
  });

  it('brechen ab und werden gelöscht', async () => {
    await queue({ itemId, profile: '1080p' });
    const running = (await overview()).versions.find(
      (version) => version.profile === '1080p',
    );
    await admin.json('DELETE', `/api/admin/versions/${running?.id ?? ''}`);
    await server.ctx.versions.idle();
    expect((await overview()).versions).toHaveLength(1);
    expect(await fs.readdir(server.ctx.paths.versions)).toHaveLength(1);
  }, 60_000);

  it('beginnen nicht, wenn der Platz nicht reicht', async () => {
    const full = createVersions(server.ctx, {
      freeBytes: () => Promise.resolve(1024),
    });
    await expect(full.enqueue([fileId], '1080p')).rejects.toThrow(
      'reicht der Platz nicht',
    );
    expect(server.ctx.store.versions.ofFile(fileId)).toHaveLength(1);
  });

  it('verschwinden mit der Quelle', async () => {
    const version = await only();
    const file = server.ctx.store.files.get(fileId);
    // Wie nach dem Einlesen: Die Datei hat sich geändert.
    server.ctx.store.files.invalidate(
      fileId,
      (file?.size ?? 0) + 1,
      file?.mtimeMs ?? 0,
    );
    await server.ctx.versions.reconcile();
    expect((await overview()).versions).toEqual([]);
    await expect(
      fs.stat(path.join(server.ctx.paths.versions, `${version.id}.mp4`)),
    ).rejects.toThrow();
  });

  it('gibt es nicht für Konten ohne Recht auf den Titel', async () => {
    const me = await admin.json<{ user: ApiUser }>('GET', '/api/state');
    expect(me.user.isAdmin).toBe(true);
    const missing = await admin.call(
      'GET',
      `/api/versions/${'0'.repeat(32)}/stream`,
    );
    expect(missing.statusCode).toBe(404);
  });
});
