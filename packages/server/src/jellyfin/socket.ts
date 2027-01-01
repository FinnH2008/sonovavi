/** WebSocket der Jellyfin-Apps: Lebenszeichen, Neuigkeiten, Fernsteuerung. */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { mayAccessRemotely } from '@sonovavi/db';
import type { AppContext, Identity, LiveSessions } from '../context.js';
import { clientAddress, isRemoteClient } from '../network.js';
import { parseAuthorization } from './http.js';
import { listSessions } from './sessions.js';
import { userDataFor } from './userdata.js';

const PATHS = /^\/(?:(?:emby|mediabrowser)\/)?(?:socket|embywebsocket)\/?$/i;
const KEEP_ALIVE_SECONDS = 60;

interface Connection {
  socket: WebSocket;
  token: string;
  identity: Identity;
  remote: boolean;
  lastSeen: number;
  sessionsTimer?: NodeJS.Timeout;
}

function credentials(request: IncomingMessage, url: URL): string {
  const query = [...url.searchParams].find(([key]) =>
    /^(api_?key)$/i.test(key),
  )?.[1];
  const header = (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const authorization =
    header('authorization') ?? header('x-emby-authorization');
  return (
    query ??
    (authorization ? parseAuthorization(authorization).token : undefined) ??
    header('x-emby-token') ??
    header('x-mediabrowser-token') ??
    ''
  );
}

function textOf(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data as ArrayBuffer).toString('utf8');
}

export function attachSocket(server: Server, ctx: AppContext): LiveSessions {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const connections = new Set<Connection>();
  const capabilities = new Map<string, Record<string, unknown>>();

  const deliver = (
    connection: Connection,
    message: { MessageType: string; Data?: unknown },
  ): boolean => {
    if (connection.socket.readyState !== WebSocket.OPEN) return false;
    connection.socket.send(
      JSON.stringify({ MessageId: randomUUID(), ...message }),
    );
    return true;
  };
  const bySession = (sessionId: string) =>
    [...connections].filter((c) => c.identity.session.id === sessionId);

  const drop = (connection: Connection) => {
    clearInterval(connection.sessionsTimer);
    connections.delete(connection);
  };

  const receive = (connection: Connection, data: RawData) => {
    connection.lastSeen = Date.now();
    let message: { MessageType?: unknown; Data?: unknown };
    try {
      message = JSON.parse(textOf(data)) as typeof message;
    } catch {
      return;
    }
    switch (message.MessageType) {
      case 'KeepAlive':
        deliver(connection, { MessageType: 'KeepAlive' });
        break;
      case 'SessionsStart': {
        // „Verzögerung,Abstand“ in Millisekunden.
        const interval = Number(String(message.Data ?? '').split(',')[1]);
        const send = () => {
          deliver(connection, {
            MessageType: 'Sessions',
            Data: listSessions(ctx, connection.identity),
          });
        };
        clearInterval(connection.sessionsTimer);
        send();
        connection.sessionsTimer = setInterval(
          send,
          Math.max(1000, interval || 1500),
        );
        break;
      }
      case 'SessionsStop':
        clearInterval(connection.sessionsTimer);
        break;
    }
  };

  const accept = (
    socket: WebSocket,
    token: string,
    identity: Identity,
    remote: boolean,
  ) => {
    const connection: Connection = {
      socket,
      token,
      identity,
      remote,
      lastSeen: Date.now(),
    };
    connections.add(connection);
    socket.on('message', (data) => receive(connection, data));
    socket.on('close', () => drop(connection));
    socket.on('error', (error) => {
      ctx.log.debug({ err: error }, 'WebSocket-Fehler');
    });
    deliver(connection, {
      MessageType: 'ForceKeepAlive',
      Data: KEEP_ALIVE_SECONDS,
    });
  };

  const upgrade = (request: IncomingMessage, raw: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (!PATHS.test(url.pathname)) return;
    const token = credentials(request, url);
    const ip = clientAddress(
      request.socket.remoteAddress ?? '',
      request.headers,
      ctx.config.TRUST_PROXY,
    );
    const identity = token ? ctx.auth.resolve(token, ip || null) : undefined;
    // Schlüssel sind für Anfragen da, nicht zum Fernsteuern von Geräten.
    if (!identity || identity.apiKey) {
      raw.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    const remote = isRemoteClient(ip, request.headers);
    if (remote && !mayAccessRemotely(identity.user)) {
      raw.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, raw, head, (socket) =>
      accept(socket, token, identity, remote),
    );
  };
  server.on('upgrade', upgrade);

  // Abgemeldete und verstummte Verbindungen schließen.
  const sweep = setInterval(() => {
    for (const connection of connections) {
      const identity = ctx.auth.resolve(connection.token, null);
      const silent =
        Date.now() - connection.lastSeen > KEEP_ALIVE_SECONDS * 2000;
      // Das Recht auf Zugriff von unterwegs kann inzwischen fehlen.
      const barred =
        connection.remote && identity && !mayAccessRemotely(identity.user);
      if (!identity || silent || barred) {
        connection.socket.terminate();
        drop(connection);
      } else {
        connection.identity = identity;
      }
    }
  }, KEEP_ALIVE_SECONDS * 500);
  sweep.unref();

  const unsubscribe = ctx.events.on((event) => {
    for (const connection of connections) {
      const { user, viewer } = connection.identity;
      if (event.type === 'userdata' && event.userId === user.id) {
        const list = event.itemIds.flatMap((id) =>
          ctx.store.items.getListed(id, viewer)
            ? [userDataFor(ctx, { viewer }, id)]
            : [],
        );
        if (list.length) {
          deliver(connection, {
            MessageType: 'UserDataChanged',
            Data: { UserId: user.id, UserDataList: list },
          });
        }
      } else if (event.type === 'library') {
        const visible = ctx.store.items.getMany(event.itemIds, viewer);
        const fresh = Date.now() - 60_000;
        const added = visible.filter((item) => item.added_at > fresh);
        const updated = visible.filter((item) => item.added_at <= fresh);
        deliver(connection, {
          MessageType: 'LibraryChanged',
          Data: {
            FoldersAddedTo: [],
            FoldersRemovedFrom: [],
            ItemsAdded: added.map((item) => item.id),
            ItemsRemoved: event.removedIds,
            ItemsUpdated: updated.map((item) => item.id),
            CollectionFolders: [
              ...new Set(visible.flatMap((item) => item.library_id ?? [])),
            ],
            IsEmpty: !visible.length && !event.removedIds.length,
          },
        });
      }
    }
  });

  // Ohne das Schließen der Verbindungen könnte der Server nie ganz anhalten.
  const shutdown = () => {
    clearInterval(sweep);
    unsubscribe();
    server.off('upgrade', upgrade);
    for (const connection of connections) {
      connection.socket.terminate();
      drop(connection);
    }
    wss.close();
  };
  const close = server.close.bind(server);
  server.close = (callback) => {
    shutdown();
    return close(callback);
  };

  return {
    send: (sessionId, message) =>
      bySession(sessionId)
        .map((connection) => deliver(connection, message))
        .includes(true),
    isConnected: (sessionId) =>
      bySession(sessionId).some((c) => c.socket.readyState === WebSocket.OPEN),
    capabilities: (sessionId) => capabilities.get(sessionId),
    setCapabilities: (sessionId, value) => {
      capabilities.set(sessionId, value);
    },
  };
}
