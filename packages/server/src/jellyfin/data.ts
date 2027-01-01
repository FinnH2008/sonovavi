/** Holt aus der Datenbank, was die Übersetzung in Jellyfin-Titel braucht. */
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';
import { stableId, type ItemType, type LibraryKind } from '@sonovavi/core';
import {
  mayDownload,
  type ImageRow,
  type Library,
  type ListedItem,
  type MediaFile,
  type TrickplayInfo,
  type UserRow,
  type Viewer,
} from '@sonovavi/db';
import {
  imagesOfType,
  sourceFiles,
  sourceIdOf,
  toBaseItem,
  toFolderItem,
  wants,
  type ItemData,
  type MapContext,
  type TrackPreferences,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import type { Subject } from './http.js';
import { INTRO_ID, introFile, introItem } from './intro.js';

/** Virtuelle Ansicht „Sammlungen“, sobald es welche gibt. */
export const COLLECTIONS_VIEW_ID = stableId('sonovavi', 'collections');
/** Virtuelle Ansicht „Wiedergabelisten“, sobald man eigene hat. */
export const PLAYLISTS_VIEW_ID = stableId('sonovavi', 'playlists');
export const ROOT_ID = stableId('sonovavi', 'root');

/** Wiedergabelisten zeigt auch ein Administrator nur dem Konto selbst. */
export function ownAccount(who: Subject): boolean {
  return who.identity.user.id === who.user.id;
}

export function trackPreferences(user: UserRow): TrackPreferences {
  return {
    audioLanguage: user.audio_language,
    subtitleLanguage: user.subtitle_language,
    subtitleMode: user.subtitle_mode,
  };
}

export function mapContext(
  ctx: AppContext,
  user: UserRow,
  fields: readonly string[] | 'all',
): MapContext {
  return {
    serverId: ctx.serverId,
    canDownload: mayDownload(user),
    preferences: trackPreferences(user),
    fields:
      fields === 'all' ? 'all' : new Set(fields.map((f) => f.toLowerCase())),
  };
}

const PLAYABLE: ReadonlySet<ItemType> = new Set([
  'movie',
  'episode',
  'video',
  'extra',
]);

function trickplayFor(
  ctx: AppContext,
  item: ListedItem,
  files: readonly MediaFile[],
): Map<string, TrickplayInfo> {
  const result = new Map<string, TrickplayInfo>();
  for (const file of sourceFiles(files)) {
    const info = ctx.store.files.trickplayOf(file.id);
    if (info) result.set(sourceIdOf(item.id, file, files), info);
  }
  return result;
}

export function toDtos(
  ctx: AppContext,
  viewer: Viewer,
  rows: readonly ListedItem[],
  context: MapContext,
): BaseItemDto[] {
  if (rows.length === 0) return [];
  const { items, files } = ctx.store;
  const ids = rows.map((row) => row.id);
  const relatives = [
    ...new Set(
      rows.flatMap((row) =>
        row.type === 'episode' || row.type === 'season'
          ? [row.series_id ?? '', row.parent_id ?? ''].filter(Boolean)
          : [],
      ),
    ),
  ];
  const images = items.imagesFor([...ids, ...relatives]);
  const tags = items.tagsFor([...ids, ...relatives]);
  const media = files.ofItems(
    rows.filter((row) => PLAYABLE.has(row.type)).map((row) => row.id),
  );
  const parents = new Map(
    relatives.flatMap((id) => {
      const item = items.get(id);
      return item
        ? [[id, { item, images: images.get(id) ?? [] }] as const]
        : [];
    }),
  );

  return rows.map((item) => {
    const own = media.get(item.id) ?? [];
    const nested = item.type === 'episode' || item.type === 'season';
    const series = nested ? parents.get(item.series_id ?? '') : undefined;
    const season =
      item.type === 'episode' ? parents.get(item.parent_id ?? '') : undefined;
    const data: ItemData = {
      item,
      files: own,
      images: images.get(item.id) ?? [],
      // Folgen ohne eigene Schlagworte gehören zum Genre ihrer Serie.
      tags: tags.get(item.id) ?? tags.get(item.series_id ?? '') ?? [],
      ...(series && { series }),
      ...(season && { season }),
      ...(wants(context, 'ProviderIds') || wants(context, 'ExternalUrls')
        ? { providerIds: items.providerIds(item.id) }
        : {}),
      ...(wants(context, 'People') && { credits: items.creditsOf(item.id) }),
    };
    if (wants(context, 'Trickplay') && own.length) {
      data.trickplay = trickplayFor(ctx, item, own);
    }
    if (
      (item.type === 'series' || item.type === 'season') &&
      wants(context, 'RecursiveItemCount')
    ) {
      data.episodeCount = items.count(
        {
          types: ['episode'],
          ...(item.type === 'series'
            ? { seriesId: item.id }
            : { parentId: item.id }),
        },
        viewer,
      );
    }
    if (context.fields === 'all') {
      const extras = items.children(item.id, 'extra');
      data.trailerCount = extras.filter(
        (e) => e.extra_kind === 'trailer',
      ).length;
      data.specialCount = extras.filter(
        (e) => e.extra_kind !== 'trailer' && e.extra_kind !== 'theme',
      ).length;
      const state = ctx.store.watching.get(viewer.userId, item.id);
      if (state) {
        data.remembered = {
          audio: state.audio_index,
          subtitle: state.subtitle_index,
        };
      }
    }
    return toBaseItem(data, context);
  });
}

/**
 * Sichtbarer Titel. Extras haben keine eigene Freigabe; für sie zählt, ob
 * der Film oder die Serie dahinter sichtbar ist.
 */
export function findListed(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): ListedItem | undefined {
  const { items, watching } = ctx.store;
  const raw = items.get(id);
  if (!raw) return undefined;
  if (raw.type !== 'extra') return items.getListed(id, viewer);
  if (!raw.parent_id || !items.getListed(raw.parent_id, viewer)) {
    return undefined;
  }
  const state = watching.get(viewer.userId, id);
  return {
    ...raw,
    position_ms: state?.position_ms ?? 0,
    played: state?.played ?? 0,
    play_count: state?.play_count ?? 0,
    last_played_at: state?.last_played_at ?? null,
    favorite: state?.favorite ?? 0,
    stars: state?.stars ?? null,
    series_title: null,
    unplayed_count: null,
    child_count: null,
  };
}

export interface Playable {
  item: ListedItem;
  files: MediaFile[];
  intro: boolean;
}

/**
 * Findet, was eine App abspielen will: einen Titel, einen weiteren Teil
 * (Dateikennung) oder den Vorspann.
 */
export async function findPlayable(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): Promise<Playable | undefined> {
  if (id === INTRO_ID) {
    const file = await introFile(ctx);
    return file && { item: introItem(file), files: [file], intro: true };
  }
  const item = findListed(ctx, id, viewer);
  if (item) {
    return { item, files: ctx.store.files.ofItem(item.id), intro: false };
  }
  const part = ctx.store.files.get(id);
  const owner = part && findListed(ctx, part.itemId, viewer);
  return owner && part && part.missingSince === null
    ? { item: owner, files: [part], intro: false }
    : undefined;
}

/** Die Datei zu einer `MediaSourceId`, nur unter den Dateien des Titels. */
export function sourceFile(
  playable: Playable,
  sourceId: string | undefined,
): MediaFile | undefined {
  const { item, files } = playable;
  if (!sourceId || sourceId === item.id) return sourceFiles(files)[0];
  return files.find((file) => file.id === sourceId);
}

const COLLECTION_TYPES: Record<
  Exclude<LibraryKind, 'photos'>,
  'movies' | 'tvshows' | 'homevideos'
> = { movies: 'movies', shows: 'tvshows', videos: 'homevideos' };

export function visibleLibraries(ctx: AppContext, viewer: Viewer): Library[] {
  return ctx.store.libraries.list().filter(
    (library) =>
      // Fotos kennt die Jellyfin-Schnittstelle hier nicht.
      library.kind !== 'photos' &&
      (!viewer.libraryIds || viewer.libraryIds.includes(library.id)),
  );
}

/** Neueste Titel einer Bibliothek, aus deren Hintergründen ihr Bild stammt. */
export function libraryImages(
  ctx: AppContext,
  libraryId: string,
  viewer: Viewer,
): ImageRow[] {
  const newest = ctx.store.items.list(
    {
      libraryId,
      types: ['movie', 'series', 'video'],
      sort: [{ key: 'added', desc: true }],
      limit: 30,
    },
    viewer,
  );
  const images = ctx.store.items.imagesFor(newest.map((item) => item.id));
  return newest.flatMap(
    (item) =>
      imagesOfType(images.get(item.id) ?? [], 'Backdrop', item.type)[0] ?? [],
  );
}

export function libraryFolder(
  ctx: AppContext,
  library: Library,
  viewer: Viewer,
): BaseItemDto {
  const image = libraryImages(ctx, library.id, viewer)[0];
  return toFolderItem({
    id: library.id,
    name: library.name,
    serverId: ctx.serverId,
    kind: 'CollectionFolder',
    collectionType:
      COLLECTION_TYPES[library.kind as Exclude<LibraryKind, 'photos'>],
    childCount: ctx.store.items.count(
      { libraryId: library.id, types: ['movie', 'series', 'video'] },
      viewer,
    ),
    ...(image && { image }),
  });
}

export function userViews(
  ctx: AppContext,
  viewer: Viewer,
  /** Ob die Anfrage vom Konto selbst kommt; nur dann zählen seine Listen. */
  own: boolean,
): BaseItemDto[] {
  const views = visibleLibraries(ctx, viewer).map((library) =>
    libraryFolder(ctx, library, viewer),
  );
  const collections = ctx.store.items.count({ types: ['collection'] }, viewer);
  if (collections > 0) {
    views.push(
      toFolderItem({
        id: COLLECTIONS_VIEW_ID,
        name: 'Sammlungen',
        serverId: ctx.serverId,
        kind: 'CollectionFolder',
        collectionType: 'boxsets',
        childCount: collections,
      }),
    );
  }
  const playlists = own ? ctx.store.playlists.count(viewer.userId) : 0;
  if (playlists > 0) {
    views.push(
      toFolderItem({
        id: PLAYLISTS_VIEW_ID,
        name: 'Wiedergabelisten',
        serverId: ctx.serverId,
        kind: 'CollectionFolder',
        collectionType: 'playlists',
        childCount: playlists,
      }),
    );
  }
  return views;
}
