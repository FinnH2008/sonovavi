import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, migrationNames } from '../connection.js';

describe('Migration der Fotobibliotheken', () => {
  it('baut die Bibliotheken um, ohne Titel zu verlieren', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(
      db,
      migrationNames().filter((name) => name < '015'),
    );
    db.exec(`INSERT INTO libraries (id, name, kind, paths, created_at)
        VALUES ('l', 'Filme', 'movies', '[]', 1);
      INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at)
        VALUES ('i', 'l', 'movie', 'Bleibt', 'bleibt', 1, 1);`);
    migrate(db);
    const count = () => db.prepare('SELECT COUNT(*) FROM items').pluck().get();
    expect(count()).toBe(1);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    // Die Verweise zeigen weiter auf die neue Tabelle.
    db.exec("DELETE FROM libraries WHERE id = 'l'");
    expect(count()).toBe(0);
  });
});
