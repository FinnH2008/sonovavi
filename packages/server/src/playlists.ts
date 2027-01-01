/**
 * Wiedergabelisten, gemeinsam für Weboberfläche und Jellyfin-Apps. Jede
 * Funktion prüft, dass die Liste dem Betrachter gehört; gezeigt und geändert
 * wird nur, was er auch sehen darf.
 */
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ItemType,
} from '@sonovavi/core';
import {
  mayEditPlaylists,
  type ListedItem,
  type PlaylistRow,
  type Viewer,
} from '@sonovavi/db';
import type { AppContext } from './context.js';

export const PLAYLIST_LIMITS = {
  name: 200,
  /** Listen je Konto. */
  lists: 500,
  /** Einträge je Liste. */
  entries: 5000,
} as const;

export interface PlaylistEntry {
  entryId: string;
  item: ListedItem;
}

const PLAYABLE: readonly ItemType[] = ['movie', 'episode', 'video'];

export function ownPlaylist(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): PlaylistRow {
  const row = ctx.store.playlists.get(id, viewer.userId);
  if (!row) throw new NotFoundError('Diese Wiedergabeliste gibt es nicht.');
  return row;
}

export function requirePlaylistRight(ctx: AppContext, userId: string): void {
  const user = ctx.store.users.get(userId);
  if (!user || !mayEditPlaylists(user)) {
    throw new ForbiddenError('Wiedergabelisten ändern ist nicht erlaubt.');
  }
}

/** Die eigene Liste, sofern man Listen ändern darf. */
export function editablePlaylist(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): PlaylistRow {
  const row = ownPlaylist(ctx, id, viewer);
  requirePlaylistRight(ctx, viewer.userId);
  return row;
}

/** Sichtbare Einträge mehrerer Listen mit nur einer Abfrage der Titel. */
export function entriesOf(
  ctx: AppContext,
  rows: readonly PlaylistRow[],
  viewer: Viewer,
): Map<string, PlaylistEntry[]> {
  const raw = rows.map(
    (row) => [row.id, ctx.store.playlists.entries(row.id)] as const,
  );
  const ids = new Set(raw.flatMap(([, list]) => list.map((e) => e.item_id)));
  const items = new Map(
    ctx.store.items.getMany([...ids], viewer).map((item) => [item.id, item]),
  );
  return new Map(
    raw.map(([id, list]) => [
      id,
      list.flatMap((entry) => {
        const item = items.get(entry.item_id);
        return item ? [{ entryId: entry.id, item }] : [];
      }),
    ]),
  );
}

export function playlistEntries(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): PlaylistEntry[] {
  const row = ownPlaylist(ctx, id, viewer);
  return entriesOf(ctx, [row], viewer).get(row.id) ?? [];
}

export function runtimeOf(
  ctx: AppContext,
  items: readonly ListedItem[],
): number {
  const files = ctx.store.files.ofItems(items.map((item) => item.id));
  return items.reduce(
    (sum, item) =>
      sum + (item.runtime_ms ?? files.get(item.id)?.[0]?.durationMs ?? 0),
    0,
  );
}

function tooMany(): ValidationError {
  return new ValidationError(
    `Eine Wiedergabeliste fasst höchstens ${PLAYLIST_LIMITS.entries} Einträge.`,
  );
}

/**
 * Macht aus Serien, Staffeln und Sammlungen ihre abspielbaren Titel. Mit
 * `strict` ist eine unbekannte oder verborgene Kennung ein Fehler, sonst
 * wird sie übergangen.
 */
function expand(
  ctx: AppContext,
  itemIds: readonly string[],
  viewer: Viewer,
  strict: boolean,
  room: number,
): string[] {
  const { items } = ctx.store;
  const found = new Map(
    items.getMany([...new Set(itemIds)], viewer).map((item) => [item.id, item]),
  );
  const episodes = (scope: { seriesId: string } | { parentId: string }) => {
    const list = items.list(
      { types: ['episode'], ...scope, sort: [{ key: 'number' }] },
      viewer,
    );
    // Specials (Staffel 0) ans Ende.
    return [
      ...list.filter((e) => e.season_number !== 0),
      ...list.filter((e) => e.season_number === 0),
    ].map((e) => e.id);
  };
  const titles = (item: ListedItem): string[] => {
    if (PLAYABLE.includes(item.type)) return [item.id];
    if (item.type === 'series') return episodes({ seriesId: item.id });
    if (item.type === 'season') return episodes({ parentId: item.id });
    return items
      .list(
        {
          types: [...PLAYABLE, 'series', 'season'],
          collectionId: item.id,
          sort: [{ key: 'position' }],
        },
        viewer,
      )
      .flatMap(titles);
  };

  const result: string[] = [];
  for (const id of itemIds) {
    const item = found.get(id);
    if (!item || item.type === 'extra') {
      if (strict) throw new NotFoundError('Einer der Titel fehlt.');
      continue;
    }
    for (const title of titles(item)) result.push(title);
    if (result.length > room) throw tooMany();
  }
  return result;
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > PLAYLIST_LIMITS.name) {
    throw new ValidationError(
      `Die Wiedergabeliste braucht einen Namen mit höchstens ${PLAYLIST_LIMITS.name} Zeichen.`,
    );
  }
  return trimmed;
}

export function createPlaylist(
  ctx: AppContext,
  viewer: Viewer,
  input: { name: string; itemIds: readonly string[]; strict: boolean },
): PlaylistRow {
  requirePlaylistRight(ctx, viewer.userId);
  const name = cleanName(input.name);
  const { playlists } = ctx.store;
  return ctx.store.transaction(() => {
    if (playlists.count(viewer.userId) >= PLAYLIST_LIMITS.lists) {
      throw new ValidationError(
        `Mehr als ${PLAYLIST_LIMITS.lists} Wiedergabelisten gehen nicht.`,
      );
    }
    const titles = expand(
      ctx,
      input.itemIds,
      viewer,
      input.strict,
      PLAYLIST_LIMITS.entries,
    );
    const row = playlists.create(viewer.userId, name);
    playlists.add(row.id, titles);
    return row;
  });
}

export function addToPlaylist(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
  itemIds: readonly string[],
  strict: boolean,
): void {
  editablePlaylist(ctx, id, viewer);
  const { playlists } = ctx.store;
  const room = PLAYLIST_LIMITS.entries - playlists.entries(id).length;
  playlists.add(id, expand(ctx, itemIds, viewer, strict, room));
}

export function removeFromPlaylist(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
  entryIds: readonly string[],
): void {
  requirePlaylistRight(ctx, viewer.userId);
  // Verborgene Einträge bleiben unangetastet.
  const visible = new Set(
    playlistEntries(ctx, id, viewer).map((entry) => entry.entryId),
  );
  ctx.store.playlists.removeEntries(
    id,
    entryIds.filter((entry) => visible.has(entry)),
  );
}

/**
 * `order` nennt jeden sichtbaren Eintrag genau einmal. Verborgene behalten
 * ihren Platz.
 */
export function reorderPlaylist(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
  order: readonly string[],
): void {
  requirePlaylistRight(ctx, viewer.userId);
  const visible = new Set(
    playlistEntries(ctx, id, viewer).map((entry) => entry.entryId),
  );
  if (
    order.length !== visible.size ||
    new Set(order).size !== order.length ||
    !order.every((entry) => visible.has(entry))
  ) {
    throw new ValidationError(
      'Die Reihenfolge passt nicht mehr zur Liste. Bitte neu laden.',
    );
  }
  const next = order[Symbol.iterator]();
  ctx.store.playlists.reorder(
    id,
    ctx.store.playlists
      .entries(id)
      .map((entry) =>
        visible.has(entry.id) ? (next.next().value as string) : entry.id,
      ),
  );
}
