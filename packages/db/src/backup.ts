/** Sicherungen der Datenbank: prüfen und beim Start zurückspielen. */
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { ValidationError } from '@sonovavi/core';
import { migrate, migrationNames, type Sqlite } from './connection.js';

const MAGIC = 'SQLite format 3\0';

const damaged = () =>
  new ValidationError(
    'Die Datei ist beschädigt oder keine Sicherung von Sonovavi.',
  );

function header(file: string): string {
  const handle = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.alloc(MAGIC.length);
    fs.readSync(handle, bytes, 0, bytes.length, 0);
    return bytes.toString('latin1');
  } finally {
    fs.closeSync(handle);
  }
}

/** Aufbau ohne Leerraum, damit Zeilenenden nicht zählen. */
function schema(db: Sqlite): string {
  return db
    .prepare<[], { type: string; name: string; sql: string | null }>(
      "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name",
    )
    .all()
    .map(
      (row) => `${row.type} ${row.name} ${(row.sql ?? '').replace(/\s+/g, '')}`,
    )
    .join('\n');
}

function check(db: Sqlite): void {
  // Aus einer fremden Datei darf beim Lesen nichts ausgeführt werden.
  db.pragma('trusted_schema = OFF');
  // Eine Sicherung ist eine einzelne Datei ohne Begleiter.
  db.pragma('journal_mode = DELETE');
  if (db.pragma('quick_check', { simple: true }) !== 'ok') throw damaged();
  const applied = db
    .prepare('SELECT name FROM schema_migrations ORDER BY name')
    .pluck()
    .all() as string[];
  const known = migrationNames();
  if (applied.some((name) => !known.includes(name))) {
    throw new ValidationError(
      'Die Sicherung stammt von einer neueren Version. Bitte erst den Server aktualisieren.',
    );
  }
  if (!applied.length || applied.some((name, i) => known[i] !== name)) {
    throw damaged();
  }
  // Nur genau der Aufbau, den diese Migrationen ergeben: keine fremden Auslöser.
  const reference = new Database(':memory:');
  try {
    migrate(reference, applied);
    if (schema(reference) !== schema(db)) throw damaged();
  } finally {
    reference.close();
  }
  const admins = db
    .prepare('SELECT count(*) FROM users WHERE is_admin = 1')
    .pluck()
    .get();
  if (!admins) {
    throw new ValidationError(
      'In dieser Sicherung gibt es kein Konto für die Verwaltung.',
    );
  }
}

/**
 * Prüft, ob sich die Datei zurückspielen lässt, und macht sie eigenständig.
 * Nur auf Kopien anwenden: Die Datei kann dabei verändert werden.
 */
export function inspectBackup(file: string): void {
  if (header(file) !== MAGIC) throw damaged();
  let db: Sqlite | undefined;
  try {
    db = new Database(file, { fileMustExist: true });
    check(db);
  } catch (error) {
    throw error instanceof ValidationError ? error : damaged();
  } finally {
    db?.close();
  }
}

/** Nimmt einer Kopie den WAL-Betrieb, damit sie ohne Nebendateien auskommt. */
export function standalone(file: string): void {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
  } finally {
    db.close();
  }
}

/** Hält den jetzigen Stand in `safety` fest, auch wenn er beschädigt ist. */
function keepCurrent(database: string, safety: string): void {
  try {
    const db = new Database(database, { fileMustExist: true });
    try {
      db.prepare('VACUUM INTO ?').run(safety);
    } finally {
      db.close();
    }
    standalone(safety);
  } catch {
    fs.rmSync(safety, { force: true });
    fs.copyFileSync(database, safety);
    if (fs.existsSync(`${database}-wal`)) {
      fs.copyFileSync(`${database}-wal`, `${safety}-wal`);
    }
  }
  fs.chmodSync(safety, 0o600);
}

/**
 * Tauscht die Datenbank gegen die geprüfte Datei `pending`. Nur aufrufen,
 * solange niemand die Datenbank geöffnet hat.
 */
export function replaceDatabase(
  database: string,
  pending: string,
  safety: string,
): void {
  inspectBackup(pending);
  if (fs.existsSync(database)) keepCurrent(database, safety);
  // Ein altes Protokoll würde in die neue Datei eingespielt.
  fs.rmSync(`${database}-wal`, { force: true });
  fs.rmSync(`${database}-shm`, { force: true });
  fs.renameSync(pending, database);
}
