/** Server-Sent Events: nur das, was die angemeldete Person angeht. */
import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { ServerEvent } from '@sonovavi/core';
import type { AppContext, Identity } from '../context.js';
import type { Rooms } from './rooms.js';

const HEARTBEAT_MS = 20_000;

function concerns(event: ServerEvent, identity: Identity, rooms: Rooms) {
  switch (event.type) {
    case 'userdata':
    case 'stopped':
      return event.userId === identity.user.id;
    case 'scan':
    case 'analysis':
    case 'playing':
      return identity.user.is_admin === 1;
    case 'room':
    case 'reaction':
      return rooms.isMember(event.code, identity.user.id);
    case 'library':
      return true;
  }
}

export function eventRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  rooms: Rooms,
): void {
  const open = new Set<ServerResponse>();
  // Offene Ströme würden sonst das Beenden aufhalten.
  app.addHook('preClose', (done) => {
    for (const response of open) response.end();
    done();
  });

  app.get('/api/events', (request, reply) => {
    const identity = ctx.auth.requireUser(request);
    reply.hijack();
    const response = reply.raw;
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      // nginx würde die Ereignisse sonst sammeln.
      'x-accel-buffering': 'no',
    });
    response.write('retry: 3000\n\n');
    open.add(response);
    const off = ctx.events.on((event) => {
      if (concerns(event, identity, rooms)) {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    });
    const beat = setInterval(() => {
      // Abgemeldete Geräte sollen nicht weiter mithören.
      const valid = identity.apiKey
        ? ctx.store.apiKeys.findByHash(identity.session.token_hash)
        : ctx.store.users.findSession(identity.session.token_hash);
      if (valid) {
        response.write(': ping\n\n');
      } else response.end();
    }, HEARTBEAT_MS);
    response.on('close', () => {
      clearInterval(beat);
      off();
      open.delete(response);
    });
  });
}
