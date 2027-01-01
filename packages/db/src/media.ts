/** Abfragen der Medienverwaltung: Dateiliste, Papierkorb, Fassungen. */
import type { Sqlite } from './connection.js';

export type MediaView = 'all' | 'duplicates' | 'missing' | 'unmatched';

export interface MediaListQuery {
  view: MediaView;
  search?: string;
  libraryId?: string;
  sort?: string;
  offset: number;
  limit: number;
}

export interface MediaListRow {
  file_id: string;
  item_id: string;
  library_id: string;
  type: string;
  title: string;
  number: number | null;
  season_number: number | null;
  series_title: string | null;
  path: string;
  size: number;
  width: number | null;
  height: number | null;
  dynamic_range: string | null;
  duration_ms: number;
  streams: string;
  missing_since: number | null;
}

export interface TrashRow {
  id: string;
  file_id: string | null;
  root: string;
  original_path: string;
  moves: string;
  size: number;
  deleted_at: number;
}

const SORTS: Record<string, string> = {
  title: 'COALESCE(s.sort_title, i.sort_title), i.season_number, i.number',
  size: 'f.size DESC',
  added: 'f.added_at DESC',
  path: 'f.path',
  duration: 'f.duration_ms DESC',
  resolution: 'f.height DESC NULLS LAST',
  codec: `(SELECT json_extract(value, '$.codec') FROM json_each(f.streams)
    WHERE json_extract(value, '$.type') = 'video' LIMIT 1) NULLS LAST`,
};

const VIEWS: Record<MediaView, string> = {
  all: '1',
  missing: 'f.missing_since IS NOT NULL',
  unmatched: `(i.match_state = 'unmatched' OR s.match_state = 'unmatched')`,
  // Mehrere Dateien für denselben Teil, oder derselbe Film als zwei Einträge.
  duplicates: `f.missing_since IS NULL AND i.type IN ('movie', 'video', 'episode') AND (
    EXISTS (SELECT 1 FROM files x WHERE x.item_id = f.item_id AND x.id <> f.id
      AND x.part IS f.part AND x.missing_since IS NULL)
    OR (i.type = 'movie' AND EXISTS (
      SELECT 1 FROM provider_ids p
      JOIN provider_ids o ON o.provider = p.provider AND o.value = p.value AND o.item_id <> p.item_id
      JOIN items oi ON oi.id = o.item_id AND oi.type = 'movie'
      JOIN files x ON x.item_id = oi.id AND x.missing_since IS NULL
      WHERE p.item_id = i.id AND p.provider IN ('tmdb', 'imdb'))))`,
};

export function createMediaRepo(db: Sqlite) {
  return {
    list(query: MediaListQuery): {
      rows: MediaListRow[];
      total: number;
      totalSize: number;
    } {
      const from = `FROM files f JOIN items i ON i.id = f.item_id
        LEFT JOIN items s ON s.id = i.series_id
        WHERE f.trashed_at IS NULL AND ${VIEWS[query.view]}
          AND (@library IS NULL OR i.library_id = @library)
          AND (@like IS NULL OR i.title LIKE @like ESCAPE '\\'
            OR s.title LIKE @like ESCAPE '\\' OR f.path LIKE @like ESCAPE '\\')`;
      const params = {
        library: query.libraryId ?? null,
        like: query.search
          ? `%${query.search.replace(/[\\%_]/g, '\\$&')}%`
          : null,
      };
      const sums = db
        .prepare<[object], { total: number; totalSize: number }>(
          `SELECT COUNT(*) AS total, COALESCE(SUM(f.size), 0) AS totalSize ${from}`,
        )
        .get(params) ?? { total: 0, totalSize: 0 };
      const order = SORTS[query.sort ?? ''] ?? SORTS.title;
      const rows = db
        .prepare<[object], MediaListRow>(
          `SELECT f.id AS file_id, f.item_id, i.library_id, i.type, i.title, i.number,
             i.season_number, s.title AS series_title, f.path, f.size, f.width, f.height,
             f.dynamic_range, f.duration_ms, f.streams, f.missing_since
           ${from} ORDER BY ${order}, f.item_id, f.position, f.path
           LIMIT @limit OFFSET @offset`,
        )
        .all({ ...params, limit: query.limit, offset: query.offset });
      return { rows, ...sums };
    },

    /** Alle Dateien eines Titels außerhalb des Papierkorbs, auch vermisste. */
    fileIds: (itemId: string): string[] =>
      db
        .prepare<[string], string>(
          'SELECT id FROM files WHERE item_id = ? AND trashed_at IS NULL',
        )
        .pluck()
        .all(itemId),

    trash(entry: TrashRow): void {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO trash VALUES (@id, @file_id, @root, @original_path, @moves, @size, @deleted_at)`,
        ).run(entry);
      })();
    },
    /** Die Datei bleibt beim Titel, gilt aber als nicht vorhanden. */
    setTrashed(fileId: string, path: string): void {
      const now = Date.now();
      db.prepare(
        'UPDATE files SET path = ?, trashed_at = ?, missing_since = ?, subtitles_indexed_at = NULL WHERE id = ?',
      ).run(path, now, now, fileId);
      db.prepare('DELETE FROM cues WHERE file_id = ?').run(fileId);
    },
    setRestored(fileId: string, path: string): void {
      db.prepare(
        'UPDATE files SET path = ?, trashed_at = NULL, missing_since = NULL WHERE id = ?',
      ).run(path, fileId);
    },
    trashList: (): TrashRow[] =>
      db
        .prepare<[], TrashRow>(
          'SELECT * FROM trash ORDER BY deleted_at DESC, id',
        )
        .all(),
    trashEntry: (id: string): TrashRow | undefined =>
      db
        .prepare<[string], TrashRow>('SELECT * FROM trash WHERE id = ?')
        .get(id),
    removeTrash: (id: string) =>
      db.prepare('DELETE FROM trash WHERE id = ?').run(id),

    pin: (fileId: string) =>
      db.prepare('UPDATE files SET pinned = 1 WHERE id = ?').run(fileId),
    assign: (fileId: string, itemId: string) =>
      db
        .prepare(
          `UPDATE files SET item_id = @itemId, pinned = 1,
             position = (SELECT COUNT(*) FROM files WHERE item_id = @itemId) WHERE id = @fileId`,
        )
        .run({ fileId, itemId }),

    /** Alles, was an `other` hängt, geht an `into`; `other` verschwindet. */
    merge(other: string, into: string): void {
      db.transaction(() => {
        const ids = { other, into };
        const files = db
          .prepare<[string], string>('SELECT id FROM files WHERE item_id = ?')
          .pluck()
          .all(other);
        for (const id of files) this.assign(id, into);
        db.prepare(
          `INSERT INTO user_data (user_id, item_id, position_ms, played, play_count, last_played_at,
             favorite, favorite_at, stars, audio_index, subtitle_index, continue_hidden)
           SELECT user_id, @into, position_ms, played, play_count, last_played_at,
             favorite, favorite_at, stars, NULL, NULL, continue_hidden FROM user_data WHERE item_id = @other
           ON CONFLICT (user_id, item_id) DO UPDATE SET
             position_ms = CASE WHEN COALESCE(excluded.last_played_at, 0) > COALESCE(user_data.last_played_at, 0)
               THEN excluded.position_ms ELSE user_data.position_ms END,
             played = MAX(user_data.played, excluded.played),
             play_count = user_data.play_count + excluded.play_count,
             last_played_at = NULLIF(MAX(COALESCE(user_data.last_played_at, 0), COALESCE(excluded.last_played_at, 0)), 0),
             favorite = MAX(user_data.favorite, excluded.favorite),
             favorite_at = COALESCE(user_data.favorite_at, excluded.favorite_at),
             stars = COALESCE(user_data.stars, excluded.stars),
             continue_hidden = MAX(user_data.continue_hidden, excluded.continue_hidden)`,
        ).run(ids);
        for (const sql of [
          'UPDATE playlist_entries SET item_id = @into WHERE item_id = @other',
          'UPDATE plays SET item_id = @into WHERE item_id = @other',
          'UPDATE cues SET item_id = @into WHERE item_id = @other',
          'UPDATE items SET parent_id = @into WHERE parent_id = @other',
          `INSERT OR IGNORE INTO collection_items SELECT collection_id, @into, position
             FROM collection_items WHERE item_id = @other`,
        ]) {
          db.prepare(sql).run(ids);
        }
        db.prepare('DELETE FROM items WHERE id = ?').run(other);
      })();
    },
  };
}
