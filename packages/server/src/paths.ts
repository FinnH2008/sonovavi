import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newId, type AppConfig } from '@sonovavi/core';
import type { Store } from '@sonovavi/db';
import type { DataPaths } from './context.js';

/** Liegt sowohl unter src/ als auch unter dist/ zwei Ebenen neben dem Web-Paket. */
const WEB_PACKAGE = fileURLToPath(new URL('../../web/', import.meta.url));

export function resolvePaths(config: AppConfig): DataPaths {
  const data = (name: string) => path.join(config.dataDir, name);
  const web = path.join(WEB_PACKAGE, 'dist');
  const built = path.join(web, 'intro');
  return {
    database: data('sonovavi.db'),
    images: data('images'),
    imageCache: data('cache'),
    photos: data('photos'),
    trickplay: data('trickplay'),
    transcodes: data('transcodes'),
    versions: data('versions'),
    live: data('live'),
    recordings: data('recordings'),
    intro: existsSync(built)
      ? built
      : path.join(WEB_PACKAGE, 'public', 'intro'),
    web,
  };
}

/** Die Kennung bleibt über Neustarts gleich, sonst vergessen Apps den Server. */
export function serverIdOf(store: Store): string {
  const known = store.settings.get<string>('serverId', '');
  if (known) return known;
  const id = newId();
  store.settings.set('serverId', id);
  return id;
}
