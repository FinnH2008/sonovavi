/** Metadatendienste: Zustand, Schlüssel und Untertitelsuche. */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AppConfig,
  type ApiProvider,
} from '@sonovavi/core';
import type { Store } from '@sonovavi/db';
import {
  createMetadata,
  downloadSubtitle,
  findLocalImages,
  readEpisodeNfo,
  searchSubtitles,
  type MetadataService,
  type SubtitleCredentials,
} from '@sonovavi/metadata';
import { DOWNLOADED_BASE } from '../scan/probe.js';
import type { AppContext } from '../context.js';
import type { MetadataSource } from '../scan/source.js';
import { idParam, idSchema, intSchema, parse, visibleItem } from './http.js';

const DISABLED = 'providersDisabled';
const KEYS = 'providerKeys';

const ENV_KEYS = {
  tmdb: 'TMDB_API_KEY',
  omdb: 'OMDB_API_KEY',
  mdblist: 'MDBLIST_API_KEY',
  fanart: 'FANART_API_KEY',
  opensubtitles: 'OPENSUBTITLES_API_KEY',
} as const;

const fromEnv = (config: AppConfig, id: string) =>
  id in ENV_KEYS && config[ENV_KEYS[id as keyof typeof ENV_KEYS]] !== '';

/** Schlüssel und Abschaltungen ändern sich zur Laufzeit, also je Aufruf neu. */
export function currentMetadata(
  config: AppConfig,
  store: Store,
  keys: Record<string, string>,
  online = config.METADATA_ONLINE,
): MetadataService {
  return createMetadata({
    keys,
    language: config.METADATA_LANGUAGE,
    country: config.METADATA_COUNTRY,
    online,
    dataDir: config.dataDir,
    disabled: [
      ...store.settings.get<string[]>(DISABLED, []),
      ...(config.IMDB_DATASET_ENABLED ? [] : ['imdb']),
    ],
  });
}

export function metadataSource(
  build: (online?: boolean) => MetadataService,
): MetadataSource {
  return {
    lookup: (input, signal) => build().lookup(input, signal),
    search: (input, signal) => build().search(input, signal),
    fetchById: (kind, provider, id, input, signal) =>
      build().fetchById(kind, provider, id, input, signal),
    images: (input) => build().images(input),
    // Ohne Netz bleiben nur NFO-Dateien und Bilder neben dem Video.
    lookupLocal: (input) => build(false).lookup(input),
    person: (input) => build().person(input),
    readEpisodeNfo,
    findLocalImages,
  };
}

export function storeKeys(
  store: Store,
  changes: Record<string, string | null | undefined>,
): void {
  const keys = store.settings.get<Record<string, string>>(KEYS, {});
  const next = Object.entries({ ...keys, ...changes }).filter(
    // Leer oder null entfernt den Schlüssel.
    ([id, value]) => (changes[id] === undefined ? keys[id] : value),
  );
  store.settings.set(
    KEYS,
    Object.fromEntries(next.map(([id, value]) => [id, value ?? keys[id]])),
  );
}

function credentials(ctx: AppContext): SubtitleCredentials {
  const apiKey = ctx.library.providerKeys().opensubtitles;
  if (!apiKey) {
    throw new ValidationError(
      'Für OpenSubtitles ist kein Schlüssel hinterlegt.',
    );
  }
  const { OPENSUBTITLES_USERNAME, OPENSUBTITLES_PASSWORD } = ctx.config;
  return {
    apiKey,
    ...(OPENSUBTITLES_USERNAME && { username: OPENSUBTITLES_USERNAME }),
    ...(OPENSUBTITLES_PASSWORD && { password: OPENSUBTITLES_PASSWORD }),
  };
}

function providers(ctx: AppContext): ApiProvider[] {
  const keys = ctx.library.providerKeys();
  const disabled = new Set(ctx.store.settings.get<string[]>(DISABLED, []));
  const known = currentMetadata(ctx.config, ctx.store, keys).providers();
  const all = [
    ...known,
    {
      id: 'opensubtitles',
      name: 'OpenSubtitles',
      description: 'Sucht passende Untertitel zu Filmen und Folgen.',
      needsKey: true,
      enabled: true,
      kinds: ['movie', 'series'] as ApiProvider['kinds'],
      provides: ['Untertitel'],
      signupUrl: 'https://www.opensubtitles.com/consumers',
      attribution: 'Untertitel von OpenSubtitles.com',
    },
  ];
  return all.map((provider) => ({
    ...provider,
    enabled: provider.enabled && !disabled.has(provider.id),
    hasKey: Boolean(keys[provider.id]),
    fromEnv: fromEnv(ctx.config, provider.id),
  }));
}

async function testProvider(ctx: AppContext, id: string) {
  if (id !== 'opensubtitles') {
    const keys = ctx.library.providerKeys();
    return currentMetadata(ctx.config, ctx.store, keys).testProvider(id);
  }
  try {
    await searchSubtitles({ title: 'metropolis' }, credentials(ctx));
    return { ok: true, message: 'OpenSubtitles antwortet.' };
  } catch (error) {
    const message =
      error instanceof ValidationError
        ? error.message
        : 'OpenSubtitles antwortet nicht.';
    return { ok: false, message };
  }
}

async function addSubtitle(
  ctx: AppContext,
  videoId: string,
  fileId: number,
  language: string,
): Promise<number> {
  const video = ctx.store.files.get(videoId);
  if (!video) throw new NotFoundError();
  const download = await downloadSubtitle(fileId, credentials(ctx));
  const extension = /\.(ass|ssa|vtt)$/i.exec(download.fileName)?.[1] ?? 'srt';
  const folder = path.join(ctx.config.dataDir, 'subtitles', video.id);
  const target = path.join(folder, `${fileId}.${language}.${extension}`);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(target, download.data);
  const streams = video.streams.filter((s) => s.externalPath !== target);
  const index = Math.max(
    DOWNLOADED_BASE,
    ...video.streams.map((stream) => stream.index + 1),
  );
  ctx.store.files.saveStreams(video.id, [
    ...streams,
    {
      index,
      type: 'subtitle',
      codec: extension === 'srt' ? 'subrip' : extension,
      language,
      title: 'OpenSubtitles',
      isDefault: false,
      isForced: false,
      isTextSubtitle: true,
      externalPath: target,
    },
  ]);
  ctx.events.emit({ type: 'library', itemIds: [video.itemId], removedIds: [] });
  return index;
}

export function providerRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/admin/providers', (request) => {
    ctx.auth.requireAdmin(request);
    return providers(ctx);
  });

  app.put('/api/admin/providers/:id', (request) => {
    ctx.auth.requireAdmin(request);
    const { id } = request.params as { id: string };
    const input = parse(
      z.object({
        enabled: z.boolean().optional(),
        key: z.string().trim().max(500).nullable().optional(),
      }),
      request.body,
    );
    if (!providers(ctx).some((provider) => provider.id === id)) {
      throw new NotFoundError('Diesen Dienst gibt es nicht.');
    }
    if (input.key !== undefined) {
      if (fromEnv(ctx.config, id)) {
        throw new ForbiddenError(
          'Der Schlüssel kommt aus der Umgebung und lässt sich hier nicht ändern.',
        );
      }
      storeKeys(ctx.store, { [id]: input.key });
    }
    if (input.enabled !== undefined) {
      const disabled = new Set(ctx.store.settings.get<string[]>(DISABLED, []));
      if (input.enabled) disabled.delete(id);
      else disabled.add(id);
      ctx.store.settings.set(DISABLED, [...disabled]);
    }
    return providers(ctx);
  });

  app.post('/api/admin/providers/:id/test', (request) => {
    ctx.auth.requireAdmin(request);
    return testProvider(ctx, (request.params as { id: string }).id);
  });

  // Suchen und Laden bleibt der Verwaltung: Die Datei gilt danach für alle, und
  // das Tageskontingent bei OpenSubtitles teilt sich der ganze Server.
  const video = (
    request: Parameters<typeof ctx.auth.requireAdmin>[0],
    mediaId?: string,
  ) => {
    const { viewer } = ctx.auth.requireAdmin(request);
    const item = visibleItem(ctx, idParam(request), viewer);
    const files = ctx.store.files.ofItem(item.id);
    // Wer eine andere Fassung schaut, bekommt die Untertitel zu dieser.
    const file = mediaId ? files.find((f) => f.id === mediaId) : files[0];
    if (!file) throw new NotFoundError('Zu diesem Titel gibt es keine Datei.');
    return { item, file };
  };

  app.get('/api/items/:id/subtitles', (request) => {
    const { language, mediaId } = parse(
      z.object({
        mediaId: idSchema.optional(),
        language: z
          .string()
          .regex(/^[a-z]{2}(,[a-z]{2})*$/)
          .optional(),
      }),
      request.query,
    );
    const { item, file } = video(request, mediaId);
    const owner = item.series_id ?? item.id;
    const ids = ctx.store.items.providerIds(owner);
    return searchSubtitles(
      {
        file: file.path,
        title: item.series_title ?? item.title,
        ...(ids.imdb && { imdbId: ids.imdb }),
        ...(ids.tmdb && { tmdbId: ids.tmdb }),
        ...(item.type === 'episode' && {
          season: item.season_number ?? 0,
          episode: item.number ?? 0,
        }),
        languages: language?.split(',') ?? [ctx.config.METADATA_LANGUAGE],
      },
      credentials(ctx),
    );
  });

  app.post('/api/items/:id/subtitles', async (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(
      z.object({
        mediaId: idSchema.optional(),
        fileId: intSchema.positive(),
        language: z.string().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z]{2})?$/),
      }),
      request.body,
    );
    const { file } = video(request, input.mediaId);
    const index = await addSubtitle(ctx, file.id, input.fileId, input.language);
    return { index };
  });
}
