import { newId } from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import type { Viewer } from './items.js';
import type { Library } from './rows.js';

export interface PhotoRow {
  id: string;
  library_id: string;
  path: string;
  folder: string;
  name: string;
  size: number;
  mtime_ms: number;
  width: number;
  height: number;
  taken_at: number;
  camera: string | null;
  latitude: number | null;
  longitude: number | null;
  added_at: number;
}

export type PhotoInput = Omit<PhotoRow, 'id' | 'added_at'>;

/**
 * Fotos haben keine Altersfreigabe. Konten mit Altersgrenze (oder ohne Titel
 * ohne Freigabe) sehen deshalb nur ausdrücklich zugewiesene Fotobibliotheken.
 */
export function mayViewPhotos(viewer: Viewer, library: Library): boolean {
  const chosen = viewer.libraryIds?.includes(library.id) ?? false;
  if (viewer.maxAge !== null || viewer.hideUnrated) return chosen;
  return viewer.libraryIds === null || chosen;
}

/** Ob diese Person die Bibliothek überhaupt zu Gesicht bekommt. */
export const mayViewLibrary = (viewer: Viewer, library: Library): boolean =>
  library.kind === 'photos'
    ? mayViewPhotos(viewer, library)
    : (viewer.libraryIds?.includes(library.id) ?? true);

export function createPhotoRepo(db: Sqlite) {
  const inLibraries = 'library_id IN (SELECT value FROM json_each(?))';
  return {
    get: (id: string): PhotoRow | undefined =>
      db
        .prepare<[string], PhotoRow>('SELECT * FROM photos WHERE id = ?')
        .get(id),
    ofLibrary: (libraryId: string): PhotoRow[] =>
      db
        .prepare<[string], PhotoRow>(
          'SELECT * FROM photos WHERE library_id = ?',
        )
        .all(libraryId),
    count: (libraryId: string): number =>
      db
        .prepare<[string], number>(
          'SELECT COUNT(*) FROM photos WHERE library_id = ?',
        )
        .pluck()
        .get(libraryId) ?? 0,
    /** Neueste zuerst, über mehrere Bibliotheken. */
    timeline(libraryIds: readonly string[], limit: number, offset: number) {
      const ids = JSON.stringify(libraryIds);
      return {
        total:
          db
            .prepare<[string], number>(
              `SELECT COUNT(*) FROM photos WHERE ${inLibraries}`,
            )
            .pluck()
            .get(ids) ?? 0,
        rows: db
          .prepare<[string, number, number], PhotoRow>(
            `SELECT * FROM photos WHERE ${inLibraries}
             ORDER BY taken_at DESC, id LIMIT ? OFFSET ?`,
          )
          .all(ids, limit, offset),
      };
    },
    /** Die Fotos eines Albums selbst, in Aufnahmereihenfolge. */
    inFolder(libraryId: string, folder: string, limit: number, offset: number) {
      return {
        total:
          db
            .prepare<[string, string], number>(
              'SELECT COUNT(*) FROM photos WHERE library_id = ? AND folder = ?',
            )
            .pluck()
            .get(libraryId, folder) ?? 0,
        rows: db
          .prepare<[string, string, number, number], PhotoRow>(
            `SELECT * FROM photos WHERE library_id = ? AND folder = ?
             ORDER BY taken_at, name LIMIT ? OFFSET ?`,
          )
          .all(libraryId, folder, limit, offset),
      };
    },
    /** Je Ordner: Anzahl und das neueste Foto als Titelbild. */
    folders: (libraryId: string) =>
      db
        .prepare<
          [string],
          { folder: string; count: number; taken_at: number; id: string }
        >(
          // SQLite nimmt `id` aus der Zeile mit dem größten `taken_at`.
          `SELECT folder, COUNT(*) AS count, MAX(taken_at) AS taken_at, id
           FROM photos WHERE library_id = ? GROUP BY folder`,
        )
        .all(libraryId),
    /** Legt an oder ersetzt; die Kennung bleibt beim selben Pfad. */
    save(input: PhotoInput): void {
      db.prepare(
        `INSERT INTO photos (id, library_id, path, folder, name, size, mtime_ms,
           width, height, taken_at, camera, latitude, longitude, added_at)
         VALUES (@id, @library_id, @path, @folder, @name, @size, @mtime_ms,
           @width, @height, @taken_at, @camera, @latitude, @longitude, @added_at)
         ON CONFLICT (library_id, path) DO UPDATE SET folder = excluded.folder,
           name = excluded.name, size = excluded.size,
           mtime_ms = excluded.mtime_ms, width = excluded.width,
           height = excluded.height, taken_at = excluded.taken_at,
           camera = excluded.camera, latitude = excluded.latitude,
           longitude = excluded.longitude`,
      ).run({ ...input, id: newId(), added_at: Date.now() });
    },
    remove(ids: readonly string[]): void {
      db.prepare(
        'DELETE FROM photos WHERE id IN (SELECT value FROM json_each(?))',
      ).run(JSON.stringify(ids));
    },
  };
}
