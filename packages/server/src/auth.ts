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
  stableId,
  TotpRequiredError,
  type AppConfig,
} from '@sonovavi/core';
import {
  mayAccessRemotely,
  type Store,
  type UserRow,
  type Viewer,
} from '@sonovavi/db';
import type {
  AuthService,
  Identity,
  QuickConnectRequest,
  QuickConnectService,
} from './context.js';
import { isRemote } from './network.js';
import { recoveryHash, totpStep } from './totp.js';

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
  const pending = (code: string, userId: string) => {
    prune();
    guesses.check(userId);
    const request = [...open.values()].find(
      (entry) => entry.code === code && !entry.userId,
    );
    if (!request) guesses.fail(userId);
    return request;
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
    pending,
    authorize(code, userId) {
      const request = pending(code, userId);
      if (request) request.userId = userId;
      return request;
    },
    forget(userId) {
      for (const [secret, request] of open) {
        if (request.userId === userId) open.delete(secret);
      }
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

/** Daran ist ein API-Schlüssel von einer Anmeldung zu unterscheiden. */
export const KEY_PREFIX = 'sv_';

export const isApiKey = (token: string | undefined): token is string =>
  token?.startsWith(KEY_PREFIX) ?? false;

export function bearerToken(request: FastifyRequest): string | undefined {
  return /^Bearer\s+(\S+)\s*$/i.exec(request.headers.authorization ?? '')?.[1];
}

/** Nie mit Schlüssel: Schlüssel, Webhooks und alles rund um die Datenbank. */
const NEVER = /^\/api\/admin\/(api-keys|webhooks|restore|backups\/)/;
/** Nur lesen: alles, womit sich ein Schlüssel dauerhaften Zugang verschüfe. */
const NO_WRITE =
  /^\/(api\/(auth|me|quickconnect|devices|setup|admin\/(users|invites))|quickconnect)(\/|$)/;
const READING = new Set(['GET', 'HEAD', 'OPTIONS']);

function libraryList(raw: string | null): string[] | null {
  return raw === null ? null : (JSON.parse(raw) as string[]);
}

/** Ein gesperrtes Wort meint das Genre wie das Schlagwort dieses Namens. */
function blockedTagIds(raw: string | null): string[] {
  const names = raw === null ? [] : (JSON.parse(raw) as string[]);
  return names.flatMap((name) =>
    ['genre', 'keyword'].map((kind) => stableId(kind, name.toLowerCase())),
  );
}

export function createAuthService(deps: {
  store: Store;
  config: Pick<AppConfig, 'SESSION_TTL_DAYS'>;
}): AuthService {
  const { store, config } = deps;
  const attempts = createAttemptLimiter();
  // Je Konto, nicht je Adresse: Sechs Ziffern dürfen nicht durch Wechseln der
  // Adresse zu erraten sein.
  const codes = createAttemptLimiter();
  const identities = new WeakMap<FastifyRequest, Identity>();
  /** Für unbekannte Konten, damit die Antwort gleich lange dauert. */
  let decoy: Promise<string> | undefined;

  const viewerOf = (user: UserRow): Viewer => ({
    userId: user.id,
    maxAge: user.max_age,
    libraryIds: libraryList(user.library_ids),
    // Verwaltende sehen alles.
    ...(!user.is_admin && {
      blockedTagIds: blockedTagIds(user.blocked_tags),
      hideUnrated: user.hide_unrated === 1,
    }),
  });

  function resolveKey(token: string): Identity | undefined {
    const key = store.apiKeys.findByHash(tokenHash(token));
    if (!key) return undefined;
    const user = store.users.get(key.user_id);
    // Wer die Verwaltung verliert, dessen Schlüssel ruhen.
    if (!user?.is_admin) return undefined;
    if (Date.now() - (key.last_used_at ?? 0) > 60_000) {
      store.apiKeys.touch(key.id);
    }
    return {
      user,
      viewer: viewerOf(user),
      apiKey: { id: key.id, scope: key.scope },
      // Steht in keiner Tabelle: Abmelden und Geräteliste betrifft das nicht.
      session: {
        token_hash: key.token_hash,
        id: key.id,
        user_id: user.id,
        kind: 'api',
        client: 'API',
        device_name: key.name,
        device_id: `apikey:${key.id}`,
        app_version: '',
        created_at: key.created_at,
        last_seen_at: Date.now(),
        remote_ip: null,
      },
    };
  }

  const hasSecondFactor = (userId: string) =>
    Boolean(store.totp.get(userId)?.enabled_at);

  function secondFactor(userId: string, code: string | undefined): void {
    const totp = store.totp.get(userId);
    if (!totp?.enabled_at) return;
    if (!code?.trim()) throw new TotpRequiredError();
    codes.check(userId);
    codes.fail(userId);
    const step = totpStep(totp.secret, code);
    const ok =
      step === undefined
        ? store.totp.useRecoveryCode(userId, recoveryHash(code))
        : store.totp.useStep(userId, step);
    if (!ok) throw new AuthError('Der Code stimmt nicht.');
    codes.clear(userId);
  }

  function admit(user: UserRow, request: FastifyRequest): void {
    if (!mayAccessRemotely(user) && isRemote(request)) {
      throw new ForbiddenError(
        'Dieses Konto darf nur aus dem Heimnetz zugreifen.',
      );
    }
  }

  function checkKey(identity: Identity, request: FastifyRequest): void {
    admit(identity.user, request);
    if (!identity.apiKey) return;
    // Das Routenmuster, weil der Router auch andere Schreibweisen versteht.
    const route = (request.routeOptions.url ?? '').toLowerCase();
    const writing = !READING.has(request.method);
    if (writing && identity.apiKey.scope === 'read') {
      throw new ForbiddenError('Dieser Schlüssel darf nur lesen.');
    }
    if (NEVER.test(route) || (writing && NO_WRITE.test(route))) {
      throw new ForbiddenError('Das geht nicht mit einem API-Schlüssel.');
    }
  }

  function resolve(token: string, ip: string | null): Identity | undefined {
    if (isApiKey(token)) return resolveKey(token);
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
    const bearer = bearerToken(request);
    const cookie = request.cookies[SESSION_COOKIE];
    // Schlüssel gelten nur im Kopf, nie als Cookie.
    const token = isApiKey(bearer)
      ? bearer
      : isApiKey(cookie)
        ? undefined
        : cookie;
    const identity = token ? resolve(token, request.ip) : undefined;
    if (!identity) throw new AuthError();
    checkKey(identity, request);
    identities.set(request, identity);
    return identity;
  }

  return {
    hashSecret,
    verifySecret,
    viewerOf,
    admit,
    checkKey,
    newApiKey() {
      const token = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
      return { token, hash: tokenHash(token), prefix: token.slice(0, 9) };
    },
    resolve,
    requireUser,
    requireAdmin(request) {
      const identity = requireUser(request);
      if (!identity.user.is_admin) throw new ForbiddenError();
      return identity;
    },
    hasSecondFactor,
    secondFactor,
    async login(name, password, ip, code) {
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
      secondFactor(user.id, code);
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
