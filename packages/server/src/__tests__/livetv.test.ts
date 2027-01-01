/** Live-TV gegen nachgestellte Quellen: eine Liste, ein HDHomeRun, ein Sender. */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  ApiChannel,
  ApiGuide,
  ApiLiveSetup,
  ApiRecordings,
  ApiUser,
  AppState,
} from '@sonovavi/core';
import { probeFile } from '@sonovavi/media';
import { probeStream } from '../livetv/ffmpeg.js';
import { parseM3u, parseXmltv, xmltvTime } from '../livetv/parse.js';
import { conflicts } from '../livetv/recorder.js';
import { client, testServer, type TestServer } from './api-helpers.js';

const PASSWORD = 'geheim123';

const stamp = (ms: number) =>
  `${new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14)} +0000`;

describe('Listen lesen', () => {
  it('nimmt nur Netzadressen aus der M3U', () => {
    const { channels, guideUrl } = parseM3u(
      [
        '#EXTM3U url-tvg="http://guide.example/x.xml"',
        '#EXTINF:-1 tvg-id="eins" tvg-chno="1" group-title="A, B",Das Erste',
        'http://tv.example/eins.ts',
        '#EXTINF:-1,Passwort',
        'file:///etc/passwd',
        '#EXTINF:-1,Verkettet',
        'concat:http://a|file:/etc/passwd',
      ].join('\n'),
    );
    expect(guideUrl).toBe('http://guide.example/x.xml');
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      name: 'Das Erste',
      number: '1',
      group_name: 'A, B',
    });
  });

  it('löst im XMLTV keine eigenen Entitäten auf', () => {
    const start = Date.UTC(2027, 0, 1, 20);
    const guide = parseXmltv(
      `<?xml version="1.0"?>
      <!DOCTYPE tv [<!ENTITY geheim SYSTEM "file:///etc/passwd">]>
      <tv><channel id="a"><display-name>A &amp; B</display-name></channel>
      <programme start="${stamp(start)}" stop="${stamp(start + 60_000)}" channel="a">
        <title lang="de">Tom &amp; Jerry &#233; &geheim;</title>
        <desc><![CDATA[<b>fett</b>]]></desc>
      </programme></tv>`,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    expect(guide.channels.get('a')).toEqual(['A & B']);
    expect(guide.programs[0]).toMatchObject({
      startMs: start,
      title: 'Tom & Jerry é &geheim;',
      description: '<b>fett</b>',
    });
    expect(xmltvTime('20270101210000 +0100')).toBe(start);
  });

  it('erkennt Aufträge ohne freien Tuner', () => {
    const row = (id: string, start: number, end: number) => ({
      id,
      channel_id: 'c',
      channel_name: 'C',
      rule_id: null,
      user_id: null,
      title: id,
      subtitle: null,
      start_ms: start,
      end_ms: end,
      status: 'scheduled' as const,
      file: null,
      error: null,
      created_at: 0,
    });
    const rows = [row('a', 0, 10), row('b', 5, 15), row('c', 10, 20)];
    const with_ = (tuners: number) => [
      ...conflicts(rows, () => ({ id: 's', tuners })),
    ];
    expect(with_(1)).toEqual(['b']);
    expect(with_(2)).toEqual([]);
  });
});

describe('Live-TV', () => {
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let kid: ReturnType<typeof client>;
  let upstream: http.Server;
  let base = '';
  const senders = new Set<ChildProcess>();
  let sourceId = '';
  let channels: ApiChannel[] = [];
  const now = Date.now();
  const showStart = Math.floor(now / 60_000) * 60_000 - 60_000;

  /** Ein endloser Sender in Echtzeit, je Abruf ein eigenes ffmpeg. */
  function broadcast(response: http.ServerResponse) {
    const child = spawn('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-re'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25'],
      ...['-re', '-f', 'lavfi', '-i', 'sine=frequency=440'],
      ...['-c:v', 'mpeg2video', '-g', '25', '-c:a', 'mp2'],
      ...['-f', 'mpegts', 'pipe:1'],
    ]);
    senders.add(child);
    response.writeHead(200, { 'content-type': 'video/mp2t' });
    child.stdout.pipe(response);
    response.on('close', () => {
      child.kill('SIGKILL');
      senders.delete(child);
    });
  }

  const guide = () => `<?xml version="1.0"?><tv>
    <channel id="eins"><display-name>Das Erste</display-name></channel>
    <programme start="${stamp(showStart)}" stop="${stamp(showStart + 3_600_000)}" channel="eins">
      <title>Tagesschau</title></programme>
    <programme start="${stamp(showStart + 3_600_000)}" stop="${stamp(showStart + 7_200_000)}" channel="eins">
      <title>Krimi</title><sub-title>Folge 1</sub-title></programme>
    <programme start="${stamp(showStart + 86_400_000)}" stop="${stamp(showStart + 90_000_000)}" channel="eins">
      <title>Krimi</title><sub-title>Folge 2</sub-title></programme>
  </tv>`;

  beforeAll(async () => {
    upstream = http.createServer((request, response) => {
      const url = request.url ?? '';
      if (url === '/list.m3u') {
        response.end(
          `#EXTM3U url-tvg="${base}/guide.xml.gz"\n#EXTINF:-1 tvg-id="eins",Das Erste\n${base}/stream/1\n#EXTINF:-1,Zwei\n${base}/stream/2\n`,
        );
      } else if (url === '/guide.xml.gz') response.end(gzipSync(guide()));
      else if (url === '/discover.json') {
        response.end(JSON.stringify({ TunerCount: 3 }));
      } else if (url === '/lineup.json') {
        response.end(
          JSON.stringify([
            { GuideNumber: '5', GuideName: 'Fünf', URL: `${base}/stream/5` },
            { GuideNumber: '6', GuideName: 'Zu', URL: `${base}/6`, DRM: 1 },
          ]),
        );
      } else if (url === '/evil.m3u8') {
        response.end(
          '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfile:///etc/hostname\n#EXT-X-ENDLIST\n',
        );
      } else if (url.startsWith('/stream/')) broadcast(response);
      else response.writeHead(404).end();
    });
    await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    server = await testServer();
    admin = client(server);
    await admin.json('POST', '/api/setup', {
      name: 'Chefin',
      password: PASSWORD,
    });
    server.ctx.store.users.create({
      name: 'Kind',
      passwordHash: await server.ctx.auth.hashSecret(PASSWORD),
      maxAge: 12,
    });
    kid = client(server);
    await kid.json('POST', '/api/auth/login', {
      name: 'Kind',
      password: PASSWORD,
    });
    sourceId = (
      await admin.json<{ id: string }>('POST', '/api/admin/livetv/sources', {
        name: 'Liste',
        kind: 'm3u',
        url: `${base}/list.m3u`,
        tuners: 1,
      })
    ).id;
    channels = await admin.json('GET', '/api/livetv/channels');
  });

  afterAll(async () => {
    await server.close();
    for (const child of senders) child.kill('SIGKILL');
    upstream.closeAllConnections();
    upstream.close();
  });

  const first = () => channels[0]?.id ?? '';
  const second = () => channels[1]?.id ?? '';
  const watch = (who: ReturnType<typeof client>, id: string) =>
    who.call('POST', `/api/livetv/channels/${id}/watch`, {});

  it('liest Sender und gepacktes Programm', async () => {
    expect(channels.map((channel) => channel.name)).toEqual([
      'Das Erste',
      'Zwei',
    ]);
    expect(channels[0]?.now?.title).toBe('Tagesschau');
    expect(channels[0]?.next?.title).toBe('Krimi');
    const grid = await admin.json<ApiGuide>('GET', '/api/livetv/guide');
    expect(grid.total).toBe(2);
    expect(grid.channels[0]?.programs.length).toBeGreaterThan(0);
    expect(JSON.stringify(channels)).not.toContain('/stream/');
  });

  it('liest Tuner und Sender eines HDHomeRun', async () => {
    const { id } = await admin.json<{ id: string }>(
      'POST',
      '/api/admin/livetv/sources',
      { name: 'Box', kind: 'hdhomerun', url: base.replace('http://', '') },
    );
    const setup = await admin.json<ApiLiveSetup>('GET', '/api/admin/livetv');
    expect(setup.sources.find((entry) => entry.id === id)).toMatchObject({
      tuners: 3,
      channels: 1,
      error: null,
    });
    await admin.json('DELETE', `/api/admin/livetv/sources/${id}`);
  });

  it('hält Konten mit Altersgrenze draußen, bis sie freigegeben sind', async () => {
    expect((await kid.call('GET', '/api/livetv/channels')).statusCode).toBe(
      403,
    );
    expect((await watch(kid, first())).statusCode).toBe(403);
    expect((await kid.call('GET', '/api/admin/livetv')).statusCode).toBe(403);
    const state = await kid.json<AppState>('GET', '/api/state');
    expect(state.liveTv).toBe(false);
    const updated = await admin.json<ApiUser>(
      'PATCH',
      `/api/admin/users/${state.user?.id ?? ''}`,
      { canLiveTv: true },
    );
    expect(updated.canLiveTv).toBe(true);
    await kid.json('GET', '/api/livetv/channels');
    const id = state.user?.id ?? '';
    const change = (body: object) =>
      admin.json<ApiUser>('PATCH', `/api/admin/users/${id}`, body);
    // Ohne Altersgrenze gilt die Vorgabe, mit neuer Grenze wieder „aus“.
    expect((await change({ maxAge: null })).canLiveTv).toBe(true);
    expect((await change({ maxAge: 12 })).canLiveTv).toBe(false);
    await change({ canLiveTv: true });
  });

  it('spielt über HLS und gibt den Tuner beim Beenden frei', async () => {
    const opened = await watch(admin, first());
    expect(opened.statusCode, opened.body).toBe(200);
    const { url } = opened.json<{ url: string }>();
    const playlist = (await admin.call('GET', url)).body;
    const segment = /^\d+\.ts$/m.exec(playlist)?.[0] ?? '';
    const part = await admin.call('GET', url.replace('index.m3u8', segment));
    expect(part.statusCode).toBe(200);
    expect(part.rawPayload[0]).toBe(0x47);
    // Fremde Konten kommen an diese Wiedergabe nicht heran.
    expect((await kid.call('GET', url)).statusCode).toBe(404);
    // Der eine Tuner ist belegt; derselbe Sender wird aber geteilt.
    expect((await watch(admin, second())).statusCode).toBe(409);
    const shared = await watch(kid, first());
    expect(shared.statusCode).toBe(200);
    await admin.call('DELETE', url.replace('/index.m3u8', ''));
    expect((await watch(admin, second())).statusCode).toBe(409);
    await kid.call(
      'DELETE',
      shared.json<{ url: string }>().url.replace('/index.m3u8', ''),
    );
    const other = await watch(admin, second());
    expect(other.statusCode, other.body).toBe(200);
    await admin.call(
      'DELETE',
      other.json<{ url: string }>().url.replace('/index.m3u8', ''),
    );
    await vi.waitFor(() => expect(senders.size).toBe(0));
  });

  it('nimmt auf, verdrängt Zuschauer und legt die Datei ab', async () => {
    const viewing = await watch(admin, second());
    expect(viewing.statusCode).toBe(200);
    const { id } = await admin.json<{ id: string }>(
      'POST',
      '/api/livetv/recordings',
      { channelId: first(), startMs: showStart },
    );
    const row = () => server.ctx.store.liveTv.recording(id);
    expect(row()?.status).toBe('recording');
    const { url } = viewing.json<{ url: string }>();
    expect((await admin.call('GET', url)).statusCode).toBe(404);
    const part = async () => {
      const folder = path.dirname(row()?.file ?? '');
      const name = (await fs.readdir(folder)).find((n) => n.endsWith('.part'));
      return name ? (await fs.stat(path.join(folder, name))).size : 0;
    };
    await vi.waitFor(async () => expect(await part()).toBeGreaterThan(50_000), {
      timeout: 20_000,
      interval: 300,
    });
    await admin.json('DELETE', `/api/livetv/recordings/${id}`);
    expect(row()?.status).toBe('done');
    const probe = await probeFile(server.ctx.tools, row()?.file ?? '');
    expect(probe.streams.some((stream) => stream.type === 'video')).toBe(true);
    expect(
      server.ctx.store.libraries.list().map((library) => library.name),
    ).toContain('Aufnahmen');
  });

  it('plant Serien aus dem Programm und meldet Konflikte', async () => {
    const rule = await admin.json<{ id: string }>('POST', '/api/livetv/rules', {
      title: 'krimi',
      channelId: null,
    });
    const list = () =>
      admin.json<ApiRecordings>('GET', '/api/livetv/recordings');
    const planned = (await list()).recordings.filter((r) => r.fromRule);
    expect(planned.map((r) => r.subtitle)).toEqual(['Folge 1', 'Folge 2']);
    await admin.json('POST', '/api/livetv/recordings', {
      channelId: second(),
      startMs: planned[0]?.startMs,
      endMs: planned[0]?.endMs,
      title: 'Parallel',
    });
    expect(
      (await list()).recordings.find((r) => r.title === 'Parallel')?.conflict,
    ).toBe(true);
    // Eine Absage bleibt, auch wenn neu geplant wird.
    await admin.json('DELETE', `/api/livetv/recordings/${planned[0]?.id}`);
    await server.ctx.liveTv.refresh(sourceId);
    expect(
      (await list()).recordings
        .filter((r) => r.fromRule)
        .map((r) => r.status)
        .sort(),
    ).toEqual(['cancelled', 'scheduled']);
    await admin.json('DELETE', `/api/livetv/rules/${rule.id}`);
    expect(
      (await list()).recordings.filter((r) => r.status === 'scheduled'),
    ).toHaveLength(1);
  });

  it('lässt ffmpeg keine lokalen Dateien lesen', async () => {
    for (const url of [
      `${base}/evil.m3u8`,
      'file:///etc/hostname',
      'concat:/etc/hostname',
    ]) {
      await expect(probeStream(server.ctx.tools, url)).rejects.toThrow();
    }
  });

  it('nimmt nur beschreibbare Aufnahmeordner', async () => {
    const put = (dir: string) =>
      admin.call('PUT', '/api/admin/livetv/recordings-dir', { path: dir });
    await fs.writeFile(path.join(server.root, 'datei'), '');
    expect((await put(path.join(server.root, 'datei', 'x'))).statusCode).toBe(
      400,
    );
    expect((await put('relativ')).statusCode).toBe(400);
    expect((await put(path.join(server.root, 'rec'))).statusCode).toBe(200);
  });
});
