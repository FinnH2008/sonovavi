/** Gemeinsam schauen. Die Räume leben nur im Speicher. */
import { randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  type CardItem,
  type Room,
} from '@sonovavi/core';
import { mayWatchTogether } from '@sonovavi/db';
import type { Identity, AppContext } from '../context.js';
import { toCards } from './cards.js';
import { idSchema, intSchema, param, parse, visibleItem } from './http.js';

/** Ohne I, O, Q: beim Vorlesen und Abtippen nicht zu verwechseln. */
const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';
const MAX_AGE_MS = 6 * 3_600_000;
const EMPTY_MS = 5 * 60_000;
const MAX_ROOMS = 200;

interface State {
  room: Room;
  itemId: string;
  createdAt: number;
  emptySince: number | null;
}

export interface Rooms {
  isMember(code: string, userId: string): boolean;
  stop(): void;
}

function createRooms(ctx: AppContext) {
  const rooms = new Map<string, State>();
  const sweep = () => {
    const now = Date.now();
    for (const [code, state] of rooms) {
      const empty =
        state.emptySince !== null && now - state.emptySince > EMPTY_MS;
      if (!empty && now - state.createdAt <= MAX_AGE_MS) continue;
      ctx.events.emit({ type: 'room', code, room: null });
      rooms.delete(code);
    }
  };
  const timer = setInterval(sweep, 60_000);
  timer.unref();
  return {
    rooms,
    sweep,
    get(code: string): State {
      sweep();
      const state = rooms.get(code.toUpperCase());
      if (!state) throw new NotFoundError('Diesen Saal gibt es nicht mehr.');
      return state;
    },
    isMember: (code: string, userId: string) =>
      rooms.get(code)?.room.members.some((m) => m.userId === userId) ?? false,
    stop: () => clearInterval(timer),
  };
}

export function roomRoutes(app: FastifyInstance, ctx: AppContext): Rooms {
  const registry = createRooms(ctx);

  /** Die Karte geht an alle; fremde Stände haben darin nichts zu suchen. */
  const card = (itemId: string, identity: Identity): CardItem => {
    const item = visibleItem(ctx, itemId, identity.viewer);
    const [first] = toCards(ctx, [item]);
    if (!first) throw new NotFoundError();
    const { stars: _stars, ...rest } = first;
    return { ...rest, positionMs: 0, played: false, favorite: false };
  };
  const publish = (state: State, by: string) =>
    ctx.events.emit({
      type: 'room',
      code: state.room.code,
      room: state.room,
      by,
    });
  const allowed = (request: FastifyRequest) => {
    const identity = ctx.auth.requireUser(request);
    if (!mayWatchTogether(identity.user)) {
      throw new ForbiddenError('Gemeinsam schauen ist nicht erlaubt.');
    }
    return identity;
  };
  /** Nur wer den Titel sehen darf, bekommt den Raum zu sehen. */
  const access = (request: FastifyRequest) => {
    const identity = allowed(request);
    const state = registry.get(param(request, 'code'));
    visibleItem(ctx, state.itemId, identity.viewer);
    return { identity, state };
  };
  const member = (request: FastifyRequest) => {
    const found = access(request);
    const self = found.state.room.members.find(
      (m) => m.userId === found.identity.user.id,
    );
    if (!self) throw new NotFoundError('Du bist nicht in diesem Saal.');
    return { ...found, self };
  };
  const join = (state: State, { user }: Identity) => {
    if (!state.room.members.some((m) => m.userId === user.id)) {
      state.room.members.push({
        userId: user.id,
        name: user.name,
        color: user.color,
        ready: false,
      });
    }
    state.emptySince = null;
  };

  app.post('/api/rooms', (request) => {
    const identity = allowed(request);
    const { itemId } = parse(z.object({ itemId: idSchema }), request.body);
    registry.sweep();
    if (registry.rooms.size >= MAX_ROOMS) throw new RateLimitError();
    const item = card(itemId, identity);
    let code: string;
    do {
      code = Array.from(
        { length: 4 },
        () => LETTERS[randomInt(LETTERS.length)],
      ).join('');
    } while (registry.rooms.has(code));
    const state: State = {
      room: {
        code,
        item,
        hostId: identity.user.id,
        members: [],
        playing: false,
        positionMs: 0,
        at: Date.now(),
      },
      itemId,
      createdAt: Date.now(),
      emptySince: null,
    };
    join(state, identity);
    registry.rooms.set(code, state);
    return state.room;
  });

  app.get('/api/rooms/:code', (request) => access(request).state.room);

  app.post('/api/rooms/:code/join', (request) => {
    const { identity, state } = access(request);
    join(state, identity);
    publish(state, identity.user.id);
    return state.room;
  });

  app.post('/api/rooms/:code/leave', (request) => {
    const { identity, state } = member(request);
    state.room.members = state.room.members.filter(
      (m) => m.userId !== identity.user.id,
    );
    if (state.room.members.length === 0) state.emptySince = Date.now();
    publish(state, identity.user.id);
    return { ok: true };
  });

  app.post('/api/rooms/:code/ready', (request) => {
    const { identity, state, self } = member(request);
    self.ready = parse(z.object({ ready: z.boolean() }), request.body).ready;
    publish(state, identity.user.id);
    return state.room;
  });

  app.post('/api/rooms/:code/state', (request) => {
    const { identity, state } = member(request);
    const input = parse(
      z.object({ playing: z.boolean(), positionMs: intSchema.min(0) }),
      request.body,
    );
    Object.assign(state.room, input, { at: Date.now() });
    publish(state, identity.user.id);
    return state.room;
  });

  app.post('/api/rooms/:code/reaction', (request) => {
    const { identity, state } = member(request);
    const { emoji } = parse(
      z.object({ emoji: z.string().min(1).max(16) }),
      request.body,
    );
    ctx.events.emit({
      type: 'reaction',
      code: state.room.code,
      emoji,
      by: identity.user.id,
    });
    return { ok: true };
  });

  return { isMember: registry.isMember, stop: registry.stop };
}
