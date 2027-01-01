import type { Sqlite } from './connection.js';

export interface HomeRowSetting {
  id: string;
  hidden: boolean;
}

export function createHomeRepo(db: Sqlite) {
  return {
    /** Gespeicherte Reihen in der gewählten Reihenfolge. */
    rows: (userId: string): HomeRowSetting[] =>
      db
        .prepare<[string], { id: string; hidden: number }>(
          'SELECT row_id AS id, hidden FROM home_rows WHERE user_id = ? ORDER BY position',
        )
        .all(userId)
        .map((row) => ({ id: row.id, hidden: row.hidden === 1 })),
    /** Ersetzt die Liste des Kontos; leer heißt wieder wie ab Werk. */
    save(userId: string, rows: readonly HomeRowSetting[]) {
      db.transaction(() => {
        db.prepare('DELETE FROM home_rows WHERE user_id = ?').run(userId);
        const insert = db.prepare(
          'INSERT INTO home_rows (user_id, row_id, position, hidden) VALUES (?, ?, ?, ?)',
        );
        rows.forEach((row, position) => {
          insert.run(userId, row.id, position, row.hidden ? 1 : 0);
        });
      })();
    },
  };
}
