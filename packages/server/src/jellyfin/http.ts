/** Anfragen der Jellyfin-Apps lesen: Anmeldekopf, Suchparameter, Körper. */
import type { FastifyRequest } from 'fastify';
import {
  AuthError,
  ForbiddenError,
  normalizeId,
  NotFoundError,
} from '@sonovavi/core';
import type { UserRow, Viewer } from '@sonovavi/db';
import { bearerToken, isApiKey } from '../auth.js';
import type { AppContext, Identity } from '../context.js';

export interface ClientInfo {
  client: string;
  device: string;
  deviceId: string;
  version: string;
  token?: string;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** `MediaBrowser Client="…", Token="…"`, auch mit `Emby` davor. */
export function parseAuthorization(
  header: string | undefined,
): Record<string, string> {
  const rest = /^\s*(?:MediaBrowser|Emby)\s+(.*)$/is.exec(header ?? '')?.[1];
  const result: Record<string, string> = {};
  if (rest === undefined) return result;
  for (const match of rest.matchAll(
    /([A-Za-z]+)\s*=\s*(?:"([^"]*)"|([^,\s]*))/g,
  )) {
    const [, key = '', quoted, bare] = match;
    result[key.toLowerCase()] = decode(quoted ?? bare ?? '');
  }
  return result;
}

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

export function clientInfo(request: FastifyRequest): ClientInfo {
  const fields = {
    ...parseAuthorization(header(request, 'x-emby-authorization')),
    ...parseAuthorization(header(request, 'authorization')),
  };
  const query = new Query(request.query);
  const bearer = bearerToken(request);
  const token =
    (isApiKey(bearer) ? bearer : undefined) ||
    fields.token ||
    header(request, 'x-emby-token') ||
    header(request, 'x-mediabrowser-token') ||
    query.str('apikey') ||
    query.str('api_key');
  return {
    client: fields.client || 'Unbekannte App',
    device: fields.device || 'Unbekanntes Gerät',
    deviceId:
      fields.deviceid ||
      query.str('deviceid') ||
      header(request, 'user-agent') ||
      'unbekannt',
    version: fields.version || '',
    ...(token && { token }),
  };
}

/** Suchparameter ohne Rücksicht auf Groß- und Kleinschreibung. */
export class Query {
  private readonly values = new Map<string, string[]>();

  constructor(raw: unknown) {
    if (typeof raw !== 'object' || raw === null) return;
    for (const [key, value] of Object.entries(raw)) {
      const name = key.toLowerCase();
      const entries = (Array.isArray(value) ? value : [value]).filter(
        (entry) => typeof entry === 'string',
      );
      this.values.set(name, [...(this.values.get(name) ?? []), ...entries]);
    }
  }

  str(name: string): string | undefined {
    return this.values.get(name)?.[0] || undefined;
  }

  int(name: string): number | undefined {
    const text = this.str(name);
    const value = text === undefined ? Number.NaN : Number(text);
    return Number.isFinite(value) ? Math.trunc(value) : undefined;
  }

  bool(name: string): boolean | undefined {
    const value = this.str(name)?.toLowerCase();
    return value === 'true' ? true : value === 'false' ? false : undefined;
  }

  /** Mehrfach genannt, mit Komma oder mit `|` getrennt. */
  list(name: string): string[] {
    return (this.values.get(name) ?? [])
      .flatMap((entry) => entry.split(/[,|]/))
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  ids(name: string): string[] {
    return this.list(name).map(normalizeId);
  }
}

export const queryOf = (request: FastifyRequest) => new Query(request.query);

/** Körper als Objekt mit kleingeschriebenen Schlüsseln. */
export function lowerKeys(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key.toLowerCase(), entry]),
  );
}

export const bodyOf = (request: FastifyRequest) => lowerKeys(request.body);

export function param(request: FastifyRequest, name: string): string {
  return (request.params as Record<string, string | undefined>)[name] ?? '';
}

export function idParam(request: FastifyRequest, name = 'id'): string {
  const id = normalizeId(param(request, name));
  if (!/^[0-9a-f]{32}$/.test(id)) throw new NotFoundError();
  return id;
}

const identities = new WeakMap<FastifyRequest, Identity>();

export function identityOf(ctx: AppContext, request: FastifyRequest): Identity {
  const known = identities.get(request);
  if (known) return known;
  const { token } = clientInfo(request);
  const identity = token ? ctx.auth.resolve(token, request.ip) : undefined;
  if (!identity) throw new AuthError();
  ctx.auth.checkKey(identity, request);
  identities.set(request, identity);
  return identity;
}

export interface Subject {
  identity: Identity;
  /** Die Person, um deren Daten es geht. */
  user: UserRow;
  viewer: Viewer;
}

/** Fremde Konten dürfen nur Administratoren ansprechen. */
export function subjectOf(
  ctx: AppContext,
  request: FastifyRequest,
  userId?: string,
): Subject {
  const identity = identityOf(ctx, request);
  const wanted = normalizeId(
    userId ??
      (param(request, 'userId') || queryOf(request).str('userid') || ''),
  );
  if (!wanted || wanted === identity.user.id) {
    return { identity, user: identity.user, viewer: identity.viewer };
  }
  if (!identity.user.is_admin) throw new ForbiddenError();
  const user = ctx.store.users.get(wanted);
  if (!user) throw new NotFoundError('Dieses Konto gibt es nicht.');
  return { identity, user, viewer: ctx.auth.viewerOf(user) };
}

/** Seitenausschnitt aus einer fertigen Liste. */
export function page<T>(
  items: readonly T[],
  query: Query,
): { Items: T[]; TotalRecordCount: number; StartIndex: number } {
  const start = Math.max(0, query.int('startindex') ?? 0);
  const limit = query.int('limit');
  return {
    Items: items.slice(start, limit ? start + limit : undefined),
    TotalRecordCount: items.length,
    StartIndex: start,
  };
}

export const emptyResult = () => ({
  Items: [],
  TotalRecordCount: 0,
  StartIndex: 0,
});
