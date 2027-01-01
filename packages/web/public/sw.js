/* global self, caches, fetch, URL, Response */
/*
 * Nur für das Schauen ohne Server (allein über HTTPS angemeldet). Die App
 * kommt immer zuerst aus dem Netz, damit nichts eine neue Version aufhält;
 * der Zwischenspeicher springt nur ein, wenn der Server nicht antwortet.
 * Antworten der Schnittstelle werden nie angefasst.
 */
const SHELL = 'sonovavi-shell';
const MEDIA = 'sonovavi-videos';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** Gespeichertes Video oder Untertitel, mit Ausschnitten zum Springen. */
async function stored(request, path) {
  const cache = await caches.open(MEDIA);
  const hit = await cache.match(path);
  if (!hit) return new Response(null, { status: 404 });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!range || (!range[1] && !range[2])) return hit;
  const blob = await hit.blob();
  const start = range[1]
    ? Number(range[1])
    : Math.max(0, blob.size - Number(range[2]));
  const end =
    range[1] && range[2]
      ? Math.min(Number(range[2]), blob.size - 1)
      : blob.size - 1;
  if (start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${blob.size}` },
    });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'content-type': hit.headers.get('content-type') || 'video/mp4',
      'content-length': String(end - start + 1),
      'content-range': `bytes ${start}-${end}/${blob.size}`,
      'accept-ranges': 'bytes',
    },
  });
}

async function networkFirst(request, fallback) {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(fallback);
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (path.startsWith('/offline/video/') || path.startsWith('/offline/sub/')) {
    event.respondWith(stored(request, path));
  } else if (path.startsWith('/api/')) {
    return;
  } else if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/'));
  } else if (
    path.startsWith('/assets/') ||
    path === '/icon.svg' ||
    path === '/manifest.webmanifest'
  ) {
    event.respondWith(networkFirst(request, path));
  }
});
