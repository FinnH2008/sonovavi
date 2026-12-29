import { APP_VERSION, UpstreamError } from '@sonovavi/core';
import type { ProviderContext } from './types.js';

export type Service =
  | 'tmdb'
  | 'tvmaze'
  | 'wikidata'
  | 'wikipedia'
  | 'omdb'
  | 'mdblist'
  | 'imdb'
  | 'fanart'
  | 'anilist'
  | 'opensubtitles';

const TIMEOUT_MS = 12_000;
const MAX_ATTEMPTS = 2;
const MAX_WAIT_MS = 10_000;

const NAMES: Record<Service, string> = {
  tmdb: 'TMDB',
  tvmaze: 'TVmaze',
  wikidata: 'Wikidata',
  wikipedia: 'Wikipedia',
  omdb: 'OMDb',
  mdblist: 'MDBList',
  imdb: 'IMDb',
  fanart: 'fanart.tv',
  anilist: 'AniList',
  opensubtitles: 'OpenSubtitles',
};

/** Höflicher Mindestabstand zwischen zwei Aufrufen desselben Dienstes. */
const INTERVAL_MS: Record<Service, number> = {
  tmdb: 25,
  tvmaze: 500,
  wikidata: 200,
  wikipedia: 200,
  omdb: 100,
  mdblist: 200,
  imdb: 0,
  fanart: 250,
  anilist: 2000,
  opensubtitles: 250,
};

const nextSlot = new Map<string, number>();

/** Austauschbar, damit Tests nicht wirklich warten. */
export const pacing = {
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const abort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, { once: true });
    });
  },
};

async function throttle(service: Service, signal?: AbortSignal): Promise<void> {
  // Wikidata und Wikipedia gehören zum selben Betreiber und teilen das Maß.
  const bucket = service === 'wikipedia' ? 'wikidata' : service;
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(bucket) ?? 0);
  nextSlot.set(bucket, slot + INTERVAL_MS[service]);
  if (slot > now) await pacing.sleep(slot - now, signal);
}

function retryDelay(response: Response | undefined): number {
  const header = response?.headers.get('retry-after');
  if (!header) return 1000;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(header) - Date.now();
  return Number.isFinite(ms)
    ? Math.min(MAX_WAIT_MS, Math.max(0, ms))
    : MAX_WAIT_MS;
}

/** Meldungen nennen nie die Adresse, denn darin kann der Schlüssel stehen. */
function failure(service: Service, status: number): UpstreamError {
  const name = NAMES[service];
  if (status === 401 || status === 403) {
    return new UpstreamError(
      service === 'omdb'
        ? `${name} lehnt den Schlüssel ab oder das Tageslimit ist erreicht.`
        : `${name} lehnt den Schlüssel ab.`,
    );
  }
  if (status === 429) {
    return new UpstreamError(
      `${name} hat zu viele Anfragen bekommen. Versuche es später noch einmal.`,
    );
  }
  return new UpstreamError(
    status >= 500
      ? `${name} antwortet gerade nicht (Fehler ${status}).`
      : `${name} hat die Anfrage abgelehnt (Fehler ${status}).`,
  );
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export type HttpContext = Pick<ProviderContext, 'fetch' | 'signal'>;

/** 404 ergibt `undefined`, jeder andere Fehler einen UpstreamError. */
export async function request(
  ctx: HttpContext,
  service: Service,
  url: string | URL,
  options: RequestOptions = {},
): Promise<Response | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    ctx.signal?.throwIfAborted();
    await throttle(service, ctx.signal);
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response | undefined;
    let problem: UpstreamError | undefined;
    try {
      response = await ctx.fetch(url, {
        ...options,
        headers: {
          Accept: 'application/json',
          'User-Agent': `Sonovavi/${APP_VERSION}`,
          ...options.headers,
        },
        signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
      });
    } catch {
      ctx.signal?.throwIfAborted();
      // Ohne `cause`: fetch-Fehler können die vollständige Adresse enthalten.
      problem = new UpstreamError(
        timeout.aborted
          ? `${NAMES[service]} antwortet nicht rechtzeitig.`
          : `${NAMES[service]} ist nicht erreichbar.`,
      );
    }
    if (response?.ok) return response;
    if (response?.status === 404) return undefined;
    const status = response?.status;
    const retry = status === undefined || status === 429 || status >= 500;
    if (!retry || attempt >= MAX_ATTEMPTS) {
      throw status === undefined && problem
        ? problem
        : failure(service, status ?? 500);
    }
    await pacing.sleep(retryDelay(response), ctx.signal);
  }
}

export async function requestJson(
  ctx: HttpContext,
  service: Service,
  url: string | URL,
  options?: RequestOptions,
): Promise<unknown> {
  const response = await request(ctx, service, url, options);
  if (!response) return undefined;
  try {
    return await response.json();
  } catch {
    ctx.signal?.throwIfAborted();
    throw new UpstreamError(
      `${NAMES[service]} hat eine unlesbare Antwort geschickt.`,
    );
  }
}

/** Baut eine Adresse; fehlende Parameter fallen weg. */
export function withQuery(
  base: string,
  params: Record<string, string | number | undefined>,
): URL {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url;
}
