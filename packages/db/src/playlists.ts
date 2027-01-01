import { newId } from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import type { PlaylistEntryRow, PlaylistRow } from './rows.js';

/** Rechte prüft der Aufrufer: erst `get(id, userId)`, dann ändern. */
export function createPlaylistRepo(db: Sqlite) {
  const entries = (playlistId: string): PlaylistEntryRow[] =>
    db
      .prepare<[string], PlaylistEntryRow>(
        'SELECT * FROM playlist_entries WHERE playlist_id = ? ORDER BY position, id',
      )
      .all(playlistId);
  const touch = (id: string) =>
    db
      .prepare('UPDATE playlists SET updated_at = ? WHERE id = ?')
      .run(Date.now(), id);
  const find = (id: string) =>
    db
      .prepare<[string], PlaylistRow>('SELECT * FROM playlists WHERE id = ?')
      .get(id);

  return {
    entries,
    /** Ohne Prüfung des Kontos, nur für Bilder. */
    find,
    get: (id: string, userId: string): PlaylistRow | undefined => {
      const row = find(id);
      return row?.user_id === userId ? row : undefined;
    },
    list: (userId: string): PlaylistRow[] =>
      db
        .prepare<[string], PlaylistRow>(
          'SELECT * FROM playlists WHERE user_id = ? ORDER BY name COLLATE NOCASE, created_at',
        )
        .all(userId),
    count: (userId: string): number =>
      db
        .prepare<[string], number>(
          'SELECT COUNT(*) FROM playlists WHERE user_id = ?',
        )
        .pluck()
        .get(userId) ?? 0,
    create(userId: string, name: string): PlaylistRow {
      const id = newId();
      const now = Date.now();
      db.prepare('INSERT INTO playlists VALUES (?, ?, ?, ?, ?)').run(
        id,
        userId,
        name,
        now,
        now,
      );
      return find(id) as PlaylistRow;
    },
    rename(id: string, name: string) {
      db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name, id);
      touch(id);
    },
    remove: (id: string) =>
      db.prepare('DELETE FROM playlists WHERE id = ?').run(id).changes > 0,
    add(playlistId: string, itemIds: readonly string[]) {
      db.transaction(() => {
        const next =
          db
            .prepare<[string], number>(
              'SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_entries WHERE playlist_id = ?',
            )
            .pluck()
            .get(playlistId) ?? 0;
        const insert = db.prepare(
          'INSERT INTO playlist_entries VALUES (?, ?, ?, ?)',
        );
        itemIds.forEach((itemId, index) =>
          insert.run(newId(), playlistId, itemId, next + index),
        );
        touch(playlistId);
      })();
    },
    removeEntries(playlistId: string, entryIds: readonly string[]) {
      db.prepare(
        'DELETE FROM playlist_entries WHERE playlist_id = ? AND id IN (SELECT value FROM json_each(?))',
      ).run(playlistId, JSON.stringify(entryIds));
      touch(playlistId);
    },
    /** `entryIds` sind alle Einträge der Liste in neuer Folge. */
    reorder(playlistId: string, entryIds: readonly string[]) {
      db.transaction(() => {
        const move = db.prepare(
          'UPDATE playlist_entries SET position = ? WHERE id = ? AND playlist_id = ?',
        );
        entryIds.forEach((id, index) => move.run(index, id, playlistId));
        touch(playlistId);
      })();
    },
  };
}
