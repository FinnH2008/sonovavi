import { newId, type FilterRules, type SavedFilter } from '@sonovavi/core';
import type { Sqlite } from './connection.js';

export function createFilterRepo(db: Sqlite) {
  return {
    list: (userId: string, page: string): SavedFilter[] =>
      db
        .prepare<[string, string], { id: string; name: string; rules: string }>(
          `SELECT id, name, rules FROM saved_filters
           WHERE user_id = ? AND page = ? ORDER BY name`,
        )
        .all(userId, page)
        .map(({ id, name, rules }) => ({
          id,
          name,
          rules: JSON.parse(rules) as FilterRules,
        })),
    count: (userId: string): number =>
      db
        .prepare<[string], number>(
          'SELECT COUNT(*) FROM saved_filters WHERE user_id = ?',
        )
        .pluck()
        .get(userId) ?? 0,
    /** Derselbe Name auf derselben Seite wird überschrieben. */
    save(userId: string, page: string, name: string, rules: FilterRules) {
      db.prepare(
        `INSERT INTO saved_filters VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, page, name) DO UPDATE SET rules = excluded.rules`,
      ).run(newId(), userId, page, name, JSON.stringify(rules), Date.now());
    },
    remove: (userId: string, id: string): boolean =>
      db
        .prepare('DELETE FROM saved_filters WHERE id = ? AND user_id = ?')
        .run(id, userId).changes > 0,
  };
}
