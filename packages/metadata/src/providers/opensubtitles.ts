import { open } from 'node:fs/promises';
import { MediaError, UpstreamError } from '@sonovavi/core';
import { request, requestJson, withQuery, type HttpContext } from '../http.js';
import { compact, list, num, obj, positive, str } from '../util.js';

const API = 'https://api.opensubtitles.com/api/v1';
const BLOCK = 65_536;
const TOKEN_LIFETIME_MS = 12 * 60 * 60 * 1000;

export interface SubtitleCredentials {
  apiKey: string;
  username?: string;
  password?: string;
}

export interface SubtitleQuery {
  /** Videodatei, für die Suche über ihre Prüfsumme. */
  file?: string;
  title?: string;
  /** Bei Folgen die Kennung der Serie. */
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
  /** Zweistellig, etwa ['de', 'en']. */
  languages?: string[];
}

export interface SubtitleResult {
  fileId: number;
  fileName: string;
  language: string;
  release?: string;
  downloads: number;
  hearingImpaired: boolean;
  forced: boolean;
  /** Passt nachweislich zu genau dieser Datei. */
  hashMatch: boolean;
  machineTranslated: boolean;
  fps?: number;
}

export interface SubtitleDownload {
  fileName: string;
  data: Uint8Array;
  /** Verbleibende Downloads für heute. */
  remaining?: number;
}

export interface SubtitleOptions {
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}

/** Prüfsumme nach OpenSubtitles: Größe + erste und letzte 64 KiB. */
export async function movieHash(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size < BLOCK * 2) {
      throw new MediaError(
        'Die Datei ist für eine Untertitelsuche zu klein (unter 128 KiB).',
      );
    }
    let hash = BigInt(size);
    const buffer = Buffer.alloc(BLOCK);
    for (const position of [0, size - BLOCK]) {
      await handle.read(buffer, 0, BLOCK, position);
      for (let offset = 0; offset < BLOCK; offset += 8) {
        hash = BigInt.asUintN(64, hash + buffer.readBigUInt64LE(offset));
      }
    }
    return hash.toString(16).padStart(16, '0');
  } finally {
    await handle.close();
  }
}

interface Session {
  token: string;
  base: string;
  expires: number;
}
const sessions = new Map<string, Session>();

const context = (options: SubtitleOptions): HttpContext => ({
  fetch: options.fetch ?? globalThis.fetch,
  signal: options.signal,
});

async function login(
  ctx: HttpContext,
  credentials: SubtitleCredentials,
): Promise<Session | undefined> {
  const { apiKey, username, password } = credentials;
  if (!username || !password) return undefined;
  const key = JSON.stringify([apiKey, username, password]);
  const cached = sessions.get(key);
  if (cached && cached.expires > Date.now()) return cached;
  const body = obj(
    await requestJson(ctx, 'opensubtitles', `${API}/login`, {
      method: 'POST',
      headers: { 'Api-Key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),
  );
  const token = str(body['token']);
  if (!token) {
    throw new UpstreamError('OpenSubtitles hat die Anmeldung abgelehnt.');
  }
  // VIP-Konten bekommen einen eigenen Server; fremde Hosts werden ignoriert.
  const host = str(body['base_url']);
  const session = {
    token,
    base:
      host && /^[\w-]+\.opensubtitles\.com$/.test(host)
        ? `https://${host}/api/v1`
        : API,
    expires: Date.now() + TOKEN_LIFETIME_MS,
  };
  sessions.set(key, session);
  return session;
}

function headers(
  credentials: SubtitleCredentials,
  session: Session | undefined,
): Record<string, string> {
  return {
    'Api-Key': credentials.apiKey,
    ...(session && { Authorization: `Bearer ${session.token}` }),
  };
}

const imdbNumber = (id: string | undefined) =>
  id ? String(Number(id.replace(/^tt/, ''))) : undefined;

export async function searchSubtitles(
  input: SubtitleQuery,
  credentials: SubtitleCredentials,
  options: SubtitleOptions = {},
): Promise<SubtitleResult[]> {
  const ctx = context(options);
  const series = input.season !== undefined;
  const hash = input.file ? await movieHash(input.file) : undefined;
  // Sortierte, kleingeschriebene Parameter ersparen eine Weiterleitung.
  const params: Record<string, string | number | undefined> = {
    episode_number: input.episode,
    imdb_id: series ? undefined : imdbNumber(input.imdbId),
    languages:
      input.languages
        ?.map((l) => l.toLowerCase())
        .sort()
        .join(',') || undefined,
    moviehash: hash,
    parent_imdb_id: series ? imdbNumber(input.imdbId) : undefined,
    parent_tmdb_id: series ? input.tmdbId : undefined,
    query:
      input.imdbId || input.tmdbId ? undefined : input.title?.toLowerCase(),
    season_number: input.season,
    tmdb_id: series ? undefined : input.tmdbId,
  };
  const session = await login(ctx, credentials);
  const body = await requestJson(
    ctx,
    'opensubtitles',
    withQuery(`${session?.base ?? API}/subtitles`, params),
    { headers: headers(credentials, session) },
  );
  return list(obj(body)['data'])
    .flatMap((entry): SubtitleResult[] => {
      const attributes = obj(entry['attributes']);
      const file = list(attributes['files'])[0];
      const fileId = num(file?.['file_id']);
      const language = str(attributes['language']);
      if (fileId === undefined || !language) return [];
      return [
        compact<SubtitleResult>({
          fileId,
          fileName: str(file?.['file_name']) ?? `${fileId}.srt`,
          language,
          release: str(attributes['release']),
          downloads: num(attributes['download_count']) ?? 0,
          hearingImpaired: attributes['hearing_impaired'] === true,
          forced: attributes['foreign_parts_only'] === true,
          hashMatch: attributes['moviehash_match'] === true,
          machineTranslated:
            attributes['machine_translated'] === true ||
            attributes['ai_translated'] === true,
          fps: positive(attributes['fps']),
        }),
      ];
    })
    .sort(
      (a, b) =>
        Number(b.hashMatch) - Number(a.hashMatch) ||
        Number(a.machineTranslated) - Number(b.machineTranslated) ||
        b.downloads - a.downloads,
    );
}

export async function downloadSubtitle(
  fileId: number,
  credentials: SubtitleCredentials,
  options: SubtitleOptions = {},
): Promise<SubtitleDownload> {
  const ctx = context(options);
  const session = await login(ctx, credentials);
  const body = obj(
    await requestJson(
      ctx,
      'opensubtitles',
      `${session?.base ?? API}/download`,
      {
        method: 'POST',
        headers: {
          ...headers(credentials, session),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ file_id: fileId }),
      },
    ),
  );
  const link = str(body['link']);
  const file = link?.startsWith('https://')
    ? await request(ctx, 'opensubtitles', link)
    : undefined;
  if (!file) {
    throw new UpstreamError(
      'OpenSubtitles hat keine Datei zum Herunterladen geliefert.',
    );
  }
  return compact<SubtitleDownload>({
    fileName: str(body['file_name']) ?? `${fileId}.srt`,
    data: new Uint8Array(await file.arrayBuffer()),
    remaining: num(body['remaining']),
  });
}
