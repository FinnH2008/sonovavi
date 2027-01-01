/**
 * Titel auf dem Gerät speichern und ohne Server schauen. Das geht nur über
 * HTTPS. Gespeichert wird allein für das angemeldete Konto; beim Abmelden
 * verschwindet alles.
 */
import type { ApiDownloads } from '@sonovavi/core/browser';
import { useSyncExternalStore } from 'react';
import { api } from './api.js';

const KEY = 'sonovavi.offline';
const SHELL = 'sonovavi-shell';
const MEDIA = 'sonovavi-videos';

export interface OfflineEntry {
  key: string;
  fileId: string;
  title: string;
  label: string;
  size: number;
  durationMs: number;
  positionMs: number;
  /** Nur gesetzt, solange der Server die Stelle noch nicht kennt. */
  watchedAt?: number;
  tracks: { label: string; language?: string; src: string }[];
}

export interface OfflineLibrary {
  userId: string;
  entries: OfflineEntry[];
}

type Offered = ApiDownloads['entries'][number]['files'][number];

export const offlineSupported = (): boolean =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  'caches' in window;

/** Dieselbe Datei kann als Original und als Fassung gespeichert sein. */
export const offlineKey = (file: Pick<Offered, 'id' | 'url'>): string =>
  /[?&]version=([0-9a-f]{32})/.exec(file.url)?.[1] ?? file.id;

export function parseLibrary(text: string | null): OfflineLibrary | undefined {
  if (!text) return undefined;
  try {
    const value = JSON.parse(text) as Partial<OfflineLibrary>;
    return typeof value.userId === 'string' && Array.isArray(value.entries)
      ? { userId: value.userId, entries: value.entries }
      : undefined;
  } catch {
    return undefined;
  }
}

export const pendingProgress = (library: OfflineLibrary | undefined) =>
  (library?.entries ?? []).flatMap(({ fileId, positionMs, watchedAt }) =>
    watchedAt ? [{ fileId, positionMs, watchedAt }] : [],
  );

/** Was seit dem Senden weitergeschaut wurde, bleibt offen. */
export function markSynced(
  library: OfflineLibrary,
  sent: ReturnType<typeof pendingProgress>,
): OfflineLibrary {
  return {
    ...library,
    entries: library.entries.map((entry) => {
      const done = sent.some(
        (item) =>
          item.fileId === entry.fileId && item.watchedAt === entry.watchedAt,
      );
      if (!done) return entry;
      const { watchedAt: _watchedAt, ...rest } = entry;
      return rest;
    }),
  };
}

// Zustand -------------------------------------------------------------------
interface Snapshot {
  library: OfflineLibrary | undefined;
  /** Laufende Speichervorgänge, 0 bis 1. */
  loading: Record<string, number>;
}

const listeners = new Set<() => void>();
const running = new Map<string, AbortController>();
let snapshot: Snapshot | undefined;

const current = (): Snapshot =>
  (snapshot ??= {
    library:
      typeof localStorage === 'undefined'
        ? undefined
        : parseLibrary(localStorage.getItem(KEY)),
    loading: {},
  });

function publish(change: Partial<Snapshot>): void {
  snapshot = { ...current(), ...change };
  if ('library' in change) {
    if (change.library) {
      localStorage.setItem(KEY, JSON.stringify(change.library));
    } else localStorage.removeItem(KEY);
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useOffline = (): Snapshot =>
  useSyncExternalStore(subscribe, current);

export const offlineLibrary = () => current().library;

// Speichern -------------------------------------------------------------------
const setLoading = (key: string, value: number | undefined) => {
  const loading = Object.fromEntries(
    Object.entries(current().loading).filter(([other]) => other !== key),
  );
  if (value !== undefined) loading[key] = value;
  publish({ loading });
};

/** Legt die App selbst ab, damit sie ohne Server startet. */
export async function refreshShell(): Promise<void> {
  const response = await fetch('/assets.json', { cache: 'no-store' });
  // Beim Entwickeln gibt es die Liste nicht.
  if (!response.ok) return;
  const files = [
    '/',
    '/icon.svg',
    '/manifest.webmanifest',
    ...((await response.json()) as string[]),
  ];
  const cache = await caches.open(SHELL);
  for (const file of files) {
    if (file.startsWith('/assets/') && (await cache.match(file))) continue;
    const added = cache.add(new Request(file, { cache: 'no-cache' }));
    // Ohne die Seite geht nichts; fehlt sonst etwas, startet sie trotzdem.
    await (file === '/' ? added : added.catch(() => undefined));
  }
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (!files.includes(pathname)) await cache.delete(request);
  }
}

async function register(): Promise<void> {
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  await navigator.serviceWorker.ready;
}

export async function saveOffline(
  userId: string,
  title: string,
  file: Offered,
): Promise<void> {
  const key = offlineKey(file);
  if (running.has(key)) return;
  const abort = new AbortController();
  running.set(key, abort);
  setLoading(key, 0);
  const video = `/offline/video/${key}`;
  const subtitles: string[] = [];
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (
      estimate?.quota &&
      estimate.quota - (estimate.usage ?? 0) < file.size * 1.05
    ) {
      throw new Error('Auf diesem Gerät ist dafür nicht genug Platz.');
    }
    // Sonst räumt der Browser bei knappem Platz still auf.
    await navigator.storage?.persist?.();
    await register();
    await refreshShell();
    const cache = await caches.open(MEDIA);
    const tracks: OfflineEntry['tracks'] = [];
    for (const [index, track] of file.tracks.entries()) {
      const response = await fetch(track.url, { signal: abort.signal });
      if (!response.ok) continue;
      const src = `/offline/sub/${key}/${String(index)}`;
      await cache.put(src, response);
      subtitles.push(src);
      tracks.push({
        label: track.label,
        ...(track.language && { language: track.language }),
        src,
      });
    }
    const response = await fetch(file.url, { signal: abort.signal });
    if (!response.ok || !response.body) {
      throw new Error('Die Datei ließ sich nicht laden.');
    }
    let received = 0;
    let shown = 0;
    const counted = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          const done = Math.min(1, received / file.size);
          if (done - shown >= 0.01) {
            shown = done;
            if (!abort.signal.aborted) setLoading(key, done);
          }
          controller.enqueue(chunk);
        },
      }),
    );
    await cache.put(
      video,
      new Response(counted, {
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(file.size),
          'accept-ranges': 'bytes',
        },
      }),
    );
    // Inzwischen abgemeldet oder abgebrochen.
    if (abort.signal.aborted) throw new DOMException('', 'AbortError');
    const library = current().library;
    const entries = library?.userId === userId ? library.entries : [];
    publish({
      library: {
        userId,
        entries: [
          ...entries.filter((entry) => entry.key !== key),
          {
            key,
            fileId: file.id,
            title,
            label: file.label,
            size: file.size,
            durationMs: file.durationMs,
            positionMs: 0,
            tracks,
          },
        ],
      },
    });
  } catch (error) {
    const cache = await caches.open(MEDIA);
    for (const path of [video, ...subtitles]) await cache.delete(path);
    // Nach dem Abmelden soll auch der leere Speicher wieder weg.
    if (!current().library && running.size === 1) await caches.delete(MEDIA);
    if (!abort.signal.aborted) throw error;
  } finally {
    running.delete(key);
    setLoading(key, undefined);
  }
}

export const cancelOffline = (key: string): void => {
  running.get(key)?.abort();
};

export async function removeOffline(key: string): Promise<void> {
  const library = current().library;
  if (!library) return;
  const entry = library.entries.find((item) => item.key === key);
  const entries = library.entries.filter((item) => item.key !== key);
  publish({ library: { ...library, entries } });
  const cache = await caches.open(MEDIA);
  await cache.delete(`/offline/video/${key}`);
  for (const track of entry?.tracks ?? []) await cache.delete(track.src);
}

/** Beim Abmelden und Kontowechsel: nichts bleibt auf dem Gerät. */
export async function clearOffline(): Promise<void> {
  for (const abort of running.values()) abort.abort();
  publish({ library: undefined });
  if (!offlineSupported()) return;
  await Promise.all([caches.delete(MEDIA), caches.delete(SHELL)]);
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((entry) => entry.unregister()));
}

// Stand -----------------------------------------------------------------------
export function rememberPosition(key: string, positionMs: number): void {
  const library = current().library;
  if (!library) return;
  publish({
    library: {
      ...library,
      entries: library.entries.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              positionMs: Math.round(positionMs),
              watchedAt: Date.now(),
            }
          : entry,
      ),
    },
  });
}

/** Meldet nach, was ohne Server geschaut wurde. */
export async function syncProgress(userId: string): Promise<void> {
  const library = current().library;
  if (library?.userId !== userId) return;
  const entries = pendingProgress(library);
  if (!entries.length) return;
  try {
    await api.post('/offline/progress', { entries });
  } catch {
    // Beim nächsten Mal wieder.
    return;
  }
  const latest = current().library;
  if (latest?.userId === userId) {
    publish({ library: markSynced(latest, entries) });
  }
}
