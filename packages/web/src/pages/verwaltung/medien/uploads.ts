import type { ApiErrorBody } from '@sonovavi/core/browser';
import { useSyncExternalStore } from 'react';
import { withQuery } from '../../../lib/api.js';
import { adminKeys } from '../../../lib/queries.js';
import { queryClient } from '../../../lib/session.js';

export interface Upload {
  id: number;
  name: string;
  size: number;
  loaded: number;
  state: 'wartet' | 'laeuft' | 'fertig' | 'fehler';
  message?: string;
}

export interface Ziel {
  library: string;
  root: string;
  folder: string;
}

interface Job {
  file: File;
  ziel: Ziel;
  xhr?: XMLHttpRequest;
}

/** Wie viele Dateien gleichzeitig unterwegs sind. */
const PARALLEL = 2;

// Außerhalb der Seite gehalten: Wer weiterblättert, bricht nichts ab.
let list: readonly Upload[] = [];
let counter = 0;
const jobs = new Map<number, Job>();
const subscribers = new Set<() => void>();

const warn = (event: BeforeUnloadEvent) => {
  event.preventDefault();
};

function set(next: readonly Upload[]) {
  list = next;
  if (jobs.size > 0) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
  for (const notify of subscribers) notify();
}

const patch = (id: number, change: Partial<Upload>) => {
  set(list.map((u) => (u.id === id ? { ...u, ...change } : u)));
};

function finish(id: number, change: Partial<Upload>) {
  jobs.delete(id);
  patch(id, change);
  pump();
}

function start(id: number, job: Job) {
  const xhr = new XMLHttpRequest();
  job.xhr = xhr;
  const folder = job.ziel.folder.replace(/^\/+|\/+$/g, '');
  xhr.open(
    'PUT',
    withQuery('/api/admin/media/upload', {
      library: job.ziel.library,
      root: job.ziel.root,
      path: folder ? `${folder}/${job.file.name}` : job.file.name,
    }),
  );
  xhr.setRequestHeader('content-type', 'application/octet-stream');
  xhr.upload.onprogress = (event) => {
    patch(id, { loaded: event.loaded });
  };
  xhr.onload = () => {
    if (xhr.status < 300) {
      finish(id, { state: 'fertig', loaded: job.file.size });
      void queryClient.invalidateQueries({ queryKey: adminKeys.media });
      return;
    }
    if (xhr.status === 401) window.dispatchEvent(new Event('abgemeldet'));
    let message = 'Hochladen fehlgeschlagen.';
    try {
      message = (JSON.parse(xhr.responseText) as ApiErrorBody).error.message;
    } catch {
      /* Keine lesbare Antwort, etwa von einem Proxy davor. */
    }
    finish(id, { state: 'fehler', message });
  };
  xhr.onerror = () => {
    finish(id, { state: 'fehler', message: 'Verbindung abgerissen.' });
  };
  patch(id, { state: 'laeuft' });
  xhr.send(job.file);
}

function pump() {
  let running = list.filter((u) => u.state === 'laeuft').length;
  for (const upload of list) {
    if (running >= PARALLEL) return;
    const job = jobs.get(upload.id);
    if (upload.state !== 'wartet' || !job) continue;
    start(upload.id, job);
    running += 1;
  }
}

export function addUploads(files: Iterable<File>, ziel: Ziel): void {
  const added: Upload[] = [];
  for (const file of files) {
    counter += 1;
    jobs.set(counter, { file, ziel });
    added.push({
      id: counter,
      name: file.name,
      size: file.size,
      loaded: 0,
      state: 'wartet',
    });
  }
  set([...list, ...added]);
  pump();
}

/** Bricht ab oder räumt eine erledigte Zeile weg. */
export function removeUpload(id: number): void {
  const xhr = jobs.get(id)?.xhr;
  jobs.delete(id);
  set(list.filter((u) => u.id !== id));
  xhr?.abort();
  pump();
}

export const useUploads = () =>
  useSyncExternalStore(
    (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    () => list,
  );
