/**
 * Gemeinsames für die Quellen der Übernahme. Das Token steht nur im Kopf der
 * Anfrage; Fehlermeldungen nennen weder Adresse noch Antwort, damit es nirgends
 * auftauchen kann.
 */
import { UpstreamError } from '@sonovavi/core';

export const LIMITS = {
  /** Einträge je Seite. */
  page: 500,
  /** Einträge je Abfrage über alle Seiten. */
  entries: 200_000,
  /** Quellkonten, die in einem Lauf zugeordnet werden. */
  accounts: 50,
  bytes: 64 * 1024 * 1024,
  requestMs: 30_000,
  runMs: 5 * 60_000,
} as const;

export type Ids = Partial<Record<'imdb' | 'tmdb' | 'tvdb', string>>;

export interface SourceItem {
  kind: 'movie' | 'series' | 'episode';
  title: string;
  originalTitle?: string | undefined;
  year?: number | undefined;
  ids: Ids;
  /** Nur bei Folgen. */
  seriesKey?: string | undefined;
  seriesTitle?: string | undefined;
  season?: number | undefined;
  episode?: number | undefined;
}

export interface SourceState {
  played: boolean;
  playCount: number;
  positionMs: number;
  lastPlayedAt?: number | undefined;
  /** 0 bis 10. */
  rating?: number | undefined;
  favorite: boolean;
}

export interface SourcePlaylist {
  name: string;
  keys: string[];
}

export interface SourceAccount {
  states: Map<string, SourceState>;
  playlists: SourcePlaylist[];
}

export interface SourceData {
  items: Map<string, SourceItem>;
  accounts: Map<string, SourceAccount>;
  warnings: string[];
}

export interface FetchOptions {
  playlists: boolean;
  watchlist: boolean;
}

export type Json = Record<string, unknown>;

export const record = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {};
export const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(record) : [];
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value
    ? value
    : typeof value === 'number'
      ? String(value)
      : undefined;
export const num = (value: unknown): number | undefined => {
  const result = typeof value === 'string' && value ? Number(value) : value;
  return typeof result === 'number' && Number.isFinite(result)
    ? result
    : undefined;
};

export class SourceError extends UpstreamError {
  constructor(
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(message);
  }
}

async function readJson(response: Response, name: string): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const body = (response.body ?? []) as unknown as AsyncIterable<Uint8Array>;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > LIMITS.bytes) {
      throw new SourceError(`${name} schickt eine zu große Antwort.`);
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export type Get = (
  path: string,
  query?: Record<string, string | number>,
) => Promise<unknown>;

export function createGet(
  name: string,
  base: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Get {
  const root = base.replace(/\/+$/, '');
  return async (path, query = {}) => {
    const url = new URL(root + path);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, String(value));
    }
    const timeout = AbortSignal.timeout(LIMITS.requestMs);
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json', ...headers },
        // Eine Weiterleitung nähme das Token an einen anderen Ort mit.
        redirect: 'error',
        signal: AbortSignal.any([signal, timeout]),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const { status } = response;
        throw new SourceError(
          status === 401 || status === 403
            ? `${name} lehnt den Zugang ab.`
            : `${name} antwortet mit Fehler ${String(status)}.`,
          status,
        );
      }
      return await readJson(response, name);
    } catch (error) {
      if (error instanceof SourceError) throw error;
      // Ohne `cause`: fetch-Fehler können Adresse oder Kopfzeilen enthalten.
      throw new SourceError(
        signal.aborted || timeout.aborted
          ? `${name} antwortet nicht rechtzeitig.`
          : error instanceof SyntaxError
            ? `${name} hat eine unlesbare Antwort geschickt. Stimmt die Adresse?`
            : `${name} ist nicht erreichbar.`,
      );
    }
  };
}

/** Holt Seite um Seite, bis nichts mehr kommt. */
export async function pages(
  name: string,
  load: (
    start: number,
  ) => Promise<{ entries: Json[]; total?: number | undefined }>,
): Promise<Json[]> {
  const all: Json[] = [];
  for (;;) {
    const { entries, total } = await load(all.length);
    for (const entry of entries) all.push(entry);
    if (all.length > LIMITS.entries) {
      throw new SourceError(
        `${name} hat mehr Einträge, als übernommen werden.`,
      );
    }
    const done =
      total === undefined ? entries.length < LIMITS.page : all.length >= total;
    if (done || entries.length === 0) return all;
  }
}
