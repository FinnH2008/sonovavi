import dgram from 'node:dgram';
import type os from 'node:os';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { schemaErrors } from '../../../jellyfin/src/__tests__/sdk-schema.js';
import { pickAddress, startDiscovery } from '../jellyfin/discovery.js';
import { jellyfinServer, type JellyfinServer } from './jellyfin-helpers.js';

let server: JellyfinServer;
let token: string;
let port: number;

beforeAll(async () => {
  server = await jellyfinServer();
  token = await server.login('Chefin');
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const address = (server.app.server as Server).address();
  port = typeof address === 'object' && address ? address.port : 0;
}, 120_000);
afterAll(() => server.close());

interface Message {
  MessageType: string;
  Data?: unknown;
}

function connect(path: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  const inbox: Message[] = [];
  socket.on('message', (data: Buffer) =>
    inbox.push(JSON.parse(data.toString('utf8')) as Message),
  );
  const next = async (type: string): Promise<Message> => {
    await expect
      .poll(() => inbox.some((m) => m.MessageType === type), { timeout: 5000 })
      .toBe(true);
    const index = inbox.findIndex((m) => m.MessageType === type);
    const [found] = inbox.splice(index, 1);
    return found as Message;
  };
  return { socket, next };
}

const post = (url: string, payload?: object) =>
  server.app.inject({
    method: 'POST',
    url,
    headers: { 'x-emby-token': token },
    ...(payload && { payload }),
  });

describe('Socket', () => {
  it('weist ohne gültige Anmeldung ab', async () => {
    const { socket } = connect('/socket?api_key=falsch');
    const status = await new Promise((resolve) => {
      socket.on('unexpected-response', (_request, response) =>
        resolve(response.statusCode),
      );
      socket.on('error', () => resolve('error'));
    });
    expect(status).toBe(401);
  });

  it('hält die Verbindung und meldet Änderungen und Befehle', async () => {
    const { socket, next } = connect(`/emby/socket?ApiKey=${token}&deviceId=x`);
    const forced = await next('ForceKeepAlive');
    expect(forced.Data).toBe(60);
    socket.send(JSON.stringify({ MessageType: 'KeepAlive' }));
    await next('KeepAlive');

    socket.send(
      JSON.stringify({ MessageType: 'SessionsStart', Data: '0,1000' }),
    );
    const sessions = await next('Sessions');
    expect(schemaErrors('SessionInfoDto[]', sessions.Data)).toEqual([]);
    socket.send(JSON.stringify({ MessageType: 'SessionsStop' }));

    await post(`/UserFavoriteItems/${server.ids.film.id}`);
    const changed = await next('UserDataChanged');
    expect(schemaErrors('UserDataChangeInfo', changed.Data)).toEqual([]);

    server.ctx.events.emit({
      type: 'library',
      itemIds: [server.ids.film.id],
      removedIds: [],
    });
    const library = await next('LibraryChanged');
    expect(schemaErrors('LibraryUpdateInfo', library.Data)).toEqual([]);

    await post('/Sessions/Capabilities/Full', {
      SupportsMediaControl: true,
      SupportedCommands: ['DisplayMessage'],
    });
    const list = await server.app.inject({
      url: '/Sessions',
      headers: { 'x-emby-token': token },
    });
    const own = list
      .json<{ Id: string; SupportsRemoteControl: boolean }[]>()
      .find((s) => s.SupportsRemoteControl);
    expect(own).toBeDefined();
    const sent = await post(
      `/Sessions/${own?.Id}/Playing?playCommand=PlayNow&itemIds=${server.ids.film.id}`,
    );
    expect(sent.statusCode).toBe(204);
    const command = await next('Play');
    expect(command.Data).toMatchObject({ ItemIds: [server.ids.film.id] });
    socket.close();
  });
});

describe('Suche im Netz', () => {
  it('antwortet auf die Frage der Apps', async () => {
    const discovery = startDiscovery(server.ctx, { port: 0 });
    const udp = dgram.createSocket('udp4');
    try {
      const target = await discovery.ready;
      expect(target).toBeDefined();
      const reply = new Promise<Buffer>((resolve) =>
        udp.once('message', resolve),
      );
      udp.send('Who is JellyfinServer?', target ?? 0, '127.0.0.1');
      const body = JSON.parse((await reply).toString('utf8')) as object;
      expect(body).toEqual({
        Address: `http://127.0.0.1:${server.ctx.config.PORT}`,
        Id: server.ctx.serverId,
        Name: server.ctx.config.APP_NAME,
        EndpointAddress: null,
      });
    } finally {
      udp.close();
      discovery.stop();
    }
  });

  it('nennt die Adresse aus dem Netz des Fragenden', () => {
    const entry = (address: string) =>
      [
        {
          address,
          netmask: '255.255.255.0',
          family: 'IPv4',
          internal: false,
          mac: '',
          cidr: null,
        },
      ] satisfies os.NetworkInterfaceInfo[];
    const interfaces = {
      docker0: entry('172.17.0.1'),
      eth0: entry('192.168.1.5'),
      wlan0: entry('10.0.0.7'),
    };
    expect(pickAddress(interfaces, '10.0.0.99')).toBe('10.0.0.7');
    expect(pickAddress(interfaces, '192.168.1.20')).toBe('192.168.1.5');
    expect(pickAddress(interfaces, '8.8.8.8')).toBe('192.168.1.5');
  });
});
