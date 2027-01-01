import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  markSynced,
  offlineKey,
  parseLibrary,
  pendingProgress,
  type OfflineLibrary,
} from '../lib/offline.js';

const entry = (fileId: string, watchedAt?: number) => ({
  key: fileId,
  fileId,
  title: 'Film',
  label: '720p',
  size: 1,
  durationMs: 1000,
  positionMs: 500,
  tracks: [],
  ...(watchedAt && { watchedAt }),
});

describe('Gespeichertes', () => {
  it('unterscheidet Original und Fassung', () => {
    const id = 'a'.repeat(32);
    const version = 'b'.repeat(32);
    expect(offlineKey({ id, url: `/api/download/${id}` })).toBe(id);
    expect(
      offlineKey({ id, url: `/api/download/${id}?version=${version}` }),
    ).toBe(version);
  });

  it('meldet nur Offenes und lässt Neueres offen', () => {
    const library: OfflineLibrary = {
      userId: 'u',
      entries: [entry('a', 10), entry('b'), entry('c', 20)],
    };
    const sent = pendingProgress(library);
    expect(sent.map((item) => item.fileId)).toEqual(['a', 'c']);
    // Während des Sendens wurde „c“ weitergeschaut.
    const later = {
      ...library,
      entries: [entry('a', 10), entry('b'), entry('c', 30)],
    };
    expect(pendingProgress(markSynced(later, sent))).toEqual([
      { fileId: 'c', positionMs: 500, watchedAt: 30 },
    ]);
  });

  it('übersteht kaputte Angaben', () => {
    expect(parseLibrary('{')).toBeUndefined();
    expect(parseLibrary('{"entries":[]}')).toBeUndefined();
  });
});

// Der Service Worker -------------------------------------------------------
type Handler = (event: unknown) => void;

function worker(online: boolean) {
  const handlers = new Map<string, Handler>();
  const files = new Map<string, Response>([
    ['/', new Response('alt')],
    ['/offline/video/x', new Response('0123456789')],
  ]);
  const cache = {
    match: (path: string) => Promise.resolve(files.get(path)?.clone()),
  };
  vm.runInNewContext(
    fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'),
    {
      self: {
        location: { origin: 'https://kino' },
        addEventListener: (type: string, handler: Handler) =>
          handlers.set(type, handler),
      },
      caches: { open: () => Promise.resolve(cache) },
      fetch: () =>
        online
          ? Promise.resolve(new Response('neu'))
          : Promise.reject(new TypeError('offline')),
      URL,
      Response,
    },
  );
  return (path: string, mode = 'cors', range?: string) => {
    let answer: Promise<Response> | undefined;
    handlers.get('fetch')?.({
      request: {
        method: 'GET',
        url: `https://kino${path}`,
        mode,
        headers: new Headers(range ? { range } : {}),
      },
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
    });
    return answer;
  };
}

describe('Service Worker', () => {
  it('fasst die Schnittstelle nicht an', () => {
    const get = worker(false);
    expect(get('/api/state')).toBeUndefined();
    expect(get('/api/download/x', 'navigate')).toBeUndefined();
  });

  it('nimmt die App aus dem Netz und nur ohne Netz aus dem Speicher', async () => {
    expect(await (await worker(true)('/', 'navigate'))?.text()).toBe('neu');
    expect(await (await worker(false)('/abend', 'navigate'))?.text()).toBe(
      'alt',
    );
  });

  it('liefert gespeicherte Videos in Ausschnitten', async () => {
    const get = worker(false);
    const part = await get('/offline/video/x', 'no-cors', 'bytes=2-4');
    expect(part?.status).toBe(206);
    expect(part?.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(await part?.text()).toBe('234');
    const tail = await get('/offline/video/x', 'no-cors', 'bytes=-3');
    expect(await tail?.text()).toBe('789');
    expect((await get('/offline/video/y'))?.status).toBe(404);
  });
});
