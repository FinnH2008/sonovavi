import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { AppError } from '@sonovavi/core';

export type Sqlite = Database.Database;

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../migrations',
);

export function openDatabase(file: string): Sqlite {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  db.pragma('temp_store = MEMORY');
  migrate(db);
  return db;
}

export function migrationNames(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

/** Spielt fehlende Migrationen der Reihe nach ein, jede in ihrer Transaktion. */
export function migrate(db: Sqlite, files = migrationNames()): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT',
  );
  const done = new Set(
    db.prepare('SELECT name FROM schema_migrations').pluck().all() as string[],
  );
  const pending = files.filter((name) => !done.has(name));
  if (!pending.length) return;
  // Beim Neuaufbau einer Tabelle löschte SQLite sonst alles, was an ihr hängt.
  // Innerhalb einer Transaktion ließe sich das nicht mehr umschalten.
  const checked = db.pragma('foreign_keys', { simple: true }) as number;
  db.pragma('foreign_keys = OFF');
  for (const name of pending) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    try {
      db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
          name,
          Date.now(),
        );
      })();
    } catch (cause) {
      db.pragma(`foreign_keys = ${checked}`);
      throw new AppError('database', `Migration ${name} schlug fehl.`, 500, {
        cause,
      });
    }
  }
  db.pragma(`foreign_keys = ${checked}`);
}
