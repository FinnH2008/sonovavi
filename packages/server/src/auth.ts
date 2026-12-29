import {
  createHash,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AuthError,
  ForbiddenError,
  RateLimitError,
  type AppConfig,
} from '@sonovavi/core';
import type { Store, UserRow, Viewer } from '@sonovavi/db';
import type {
  AuthService,
  Identity,
  QuickConnectRequest,
  QuickConnectService,
} from './context.js';

export const SESSION_COOKIE = 'sonovavi_session';

const COST = 2 ** 15;
const BLOCK = 8;
const PARALLEL = 1;
const KEY_BYTES = 32;
const WINDOW_MS = 10 * 60_000;
const MAX_FAILURES = 8;
const QUICK_CONNECT_MS = 15 * 60_000;
const QUICK_CONNECT_OPEN = 50;
const QUICK_CONNECT_GUESSES = 10;
const DAY_MS = 86_400_000;

function derive(
  secret: string,
  salt: Buffer,
  cost: number,
  block: number,
  parallel: number,
  length: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      secret.normalize('NFKC'),
      salt,
      length,
      { N: cost, r: block, p: parallel, maxmem: 256 * cost * block },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(secret, salt, COST, BLOCK, PARALLEL, KEY_BYTES);
  return `$scrypt$ln=${Math.log2(COST)},r=${BLOCK},p=${PARALLEL}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifySecret(
  secret: string,
  hash: string,
): Promise<boolean> {
  const match = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(
    hash,
  );
  if (!match) return false;
  const [, ln, r, p, salt = '', expected = ''] = match;
  const want = Buffer.from(expected, 'base64url');
  const got = await derive(
    secret,
    Buffer.from(salt, 'base64url'),
    2 ** Number(ln),
    Number(r),
    Number(p),
    want.length,
  );
  return timingSafeEqual(got, want);
}

/** Zählt Fehlversuche je Schlüssel in einem gleitenden Fenster. */
export function createAttemptLimiter(max = MAX_FAILURES, windowMs = WINDOW_MS) {
  const failures = new Map<string, number[]>();
  const recent = (key: string) => {
    const from = Date.now() - windowMs;
    const list = (failures.get(key) ?? []).filter((at) => at > from);
    if (list.length) failures.set(key, list);
    else failures.delete(key);
    return list;
  };
  return {
    check(key: string) {
      if (recent(key).length >= max) throw new RateLimitError();
    },
    fail(key: string) {
      // Damit erfundene Namen den Speicher nicht füllen.
      if (failures.size > 5000) {
        for (const other of [...failures.keys()]) recent(other);
      }
      failures.set(key, [...recent(key), Date.now()]);
    },
    clear: (key: string) => void failures.delete(key),
  };
}

function createQuickConnect(): QuickConnectService {
  const open = new Map<string, QuickConnectRequest>();
  const guesses = createAttemptLimiter(QUICK_CONNECT_GUESSES);
  const prune = () => {
    const from = Date.now() - QUICK_CONNECT_MS;
    for (const [secret, request] of open) {
      if (request.createdAt < from) open.delete(secret);
    }
  };
  return {
    initiate(input) {
      prune();
      if (open.size >= QUICK_CONNECT_OPEN) {
        throw new RateLimitError(
          'Gerade warten zu viele Geräte auf eine Bestätigung.',
        );
      }
      const used = new Set([...open.values()].map((request) => request.code));
      let code: string;
      do code = String(randomInt(1_000_000)).padStart(6, '0');
      while (used.has(code));
      const request: QuickConnectRequest = {
        ...input,
        secret: randomBytes(32).toString('hex'),
        code,
        createdAt: Date.now(),
      };
      open.set(request.secret, request);
      return request;
    },
    bySecret(secret) {
      prune();
      return open.get(secret);
    },
    authorize(code, userId) {
      prune();
      guesses.check(userId);
      const request = [...open.values()].find(
        (entry) => entry.code === code && !entry.userId,
      );
      if (!request) {
        guesses.fail(userId);
        return undefined;
      }
      request.userId = userId;
      return request;
    },
    redeem(secret) {
      prune();
      const request = open.get(secret);
      if (!request?.userId) return undefined;
      open.delete(secret);
      return request;
    },
  };
}

const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

function libraryList(raw: string | null): string[] | null {
  return raw === null ? null : (JSON.parse(raw) as string[]);
}

export function createAuthService(deps: {
  store: Store;
  config: Pick<AppConfig, 'SESSION_TTL_DAYS'>;
}): AuthService {
  const { store, config } = deps;
  const attempts = createAttemptLimiter();
  const identities = new WeakMap<FastifyRequest, Identity>();
  /** Für unbekannte Konten, damit die Antwort gleich lange dauert. */
  let decoy: Promise<string> | undefined;

  const viewerOf = (user: UserRow): Viewer => ({
    userId: user.id,
    maxAge: user.max_age,
    libraryIds: libraryList(user.library_ids),
  });

  function resolve(token: string, ip: string | null): Identity | undefined {
    const session = store.users.findSession(tokenHash(token));
    if (!session) return undefined;
    const idle = Date.now() - session.last_seen_at;
    if (idle > config.SESSION_TTL_DAYS * DAY_MS) {
      store.users.deleteSession(session.token_hash);
      return undefined;
    }
    const user = store.users.get(session.user_id);
    if (!user) return undefined;
    if (idle > 60_000) store.users.touchSession(session, ip);
    return { user, session, viewer: viewerOf(user) };
  }

  function requireUser(request: FastifyRequest): Identity {
    const cached = identities.get(request);
    if (cached) return cached;
    const token = request.cookies[SESSION_COOKIE];
    const identity = token ? resolve(token, request.ip) : undefined;
    if (!identity) throw new AuthError();
    identities.set(request, identity);
    return identity;
  }

  return {
    hashSecret,
    verifySecret,
    viewerOf,
    resolve,
    requireUser,
    requireAdmin(request) {
      const identity = requireUser(request);
      if (!identity.user.is_admin) throw new ForbiddenError();
      return identity;
    },
    async login(name, password, ip) {
      const key = `${ip}|${name.trim().toLowerCase()}`;
      attempts.check(key);
      // Vor dem Warten zählen, sonst rutschen gleichzeitige Versuche durch.
      attempts.fail(key);
      const user = store.users.getByName(name.trim());
      decoy ??= hashSecret(randomBytes(16).toString('hex'));
      // Ohne Passwort schützt die PIN, sonst käme man an ihr vorbei hinein.
      const stored = user?.password_hash ?? user?.pin_hash;
      const matches = await verifySecret(password, stored ?? (await decoy));
      // Konten ohne beides nehmen nur ein leeres Passwort an.
      const ok = stored ? matches : user !== undefined && password === '';
      if (!user || !ok) {
        throw new AuthError('Name oder Passwort stimmen nicht.');
      }
      attempts.clear(key);
      return user;
    },
    createSession(input) {
      const token =
        input.kind === 'jellyfin'
          ? randomBytes(16).toString('hex')
          : randomBytes(32).toString('base64url');
      const session = store.users.createSession({
        token_hash: tokenHash(token),
        user_id: input.userId,
        kind: input.kind,
        client: input.client,
        device_name: input.deviceName,
        device_id: input.deviceId,
        app_version: input.appVersion,
        remote_ip: input.ip,
      });
      return { token, session };
    },
    setCookie(reply, token, request) {
      reply.setCookie(SESSION_COOKIE, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: request.protocol === 'https',
        maxAge: config.SESSION_TTL_DAYS * 86_400,
      });
    },
    clearCookie(reply: FastifyReply) {
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
    },
    quickConnect: createQuickConnect(),
  };
}
