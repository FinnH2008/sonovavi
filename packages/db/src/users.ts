import { newId } from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import type { SessionRow, UserRow } from './rows.js';

/** Verwalter dürfen immer herunterladen. */
export const mayDownload = (user: UserRow): boolean =>
  user.is_admin === 1 || user.can_download === 1;

export const mayWatchTogether = (user: UserRow): boolean =>
  user.is_admin === 1 || user.can_watch_together === 1;

/** Eigene Wiedergabelisten anlegen und ändern. */
export const mayEditPlaylists = (user: UserRow): boolean =>
  user.is_admin === 1 || user.can_playlists === 1;

/** Ohne eigene Angabe bleibt Live-TV bei jeder Art Kinderschutz aus. */
export const mayWatchLive = (user: UserRow): boolean =>
  user.is_admin === 1 ||
  (user.can_livetv === null
    ? user.max_age === null &&
      user.hide_unrated === 0 &&
      user.blocked_tags === null
    : user.can_livetv === 1);

/** Zugriff von unterwegs; Verwalter dürfen immer, damit sie sich nicht aussperren. */
export const mayAccessRemotely = (user: UserRow): boolean =>
  user.is_admin === 1 || user.remote_allowed === 1;

/**
 * Höchste Übertragungsrate des Kontos; Verwalter haben keine. Unterwegs gilt
 * zusätzlich die eigene Grenze, die kleinere gewinnt.
 */
export function bitrateLimit(
  user: UserRow,
  remote = false,
): number | undefined {
  if (user.is_admin === 1) return undefined;
  const limits = [user.max_bitrate, remote ? user.remote_bitrate : null].filter(
    (limit) => limit !== null,
  );
  return limits.length ? Math.min(...limits) : undefined;
}

export function createUserRepo(db: Sqlite) {
  const byId = db.prepare<[string], UserRow>(
    'SELECT * FROM users WHERE id = ?',
  );
  const byName = db.prepare<[string], UserRow>(
    'SELECT * FROM users WHERE name = ? COLLATE NOCASE',
  );
  const bySession = db.prepare<[string], SessionRow>(
    'SELECT * FROM sessions WHERE token_hash = ?',
  );
  return {
    count: (): number =>
      db.prepare<[], number>('SELECT COUNT(*) FROM users').pluck().get() ?? 0,
    list: (): UserRow[] =>
      db.prepare<[], UserRow>('SELECT * FROM users ORDER BY created_at').all(),
    get: (id: string) => byId.get(id),
    getByName: (name: string) => byName.get(name),
    create(input: {
      name: string;
      passwordHash: string | null;
      isAdmin?: boolean;
      color?: string;
      maxAge?: number | null;
    }): UserRow {
      const id = newId();
      db.prepare(
        `INSERT INTO users (id, name, password_hash, is_admin, color, max_age, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.name,
        input.passwordHash,
        input.isAdmin ? 1 : 0,
        input.color ?? '#d9a566',
        input.maxAge ?? null,
        Date.now(),
      );
      return byId.get(id) as UserRow;
    },
    update(id: string, patch: Partial<Omit<UserRow, 'id' | 'created_at'>>) {
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      if (keys.length === 0) return;
      db.prepare(
        `UPDATE users SET ${keys.map((key) => `${key} = @${key}`).join(', ')} WHERE id = @id`,
      ).run({ ...patch, id });
    },
    watchedMs: (userId: string, day: string): number =>
      db
        .prepare<[string, string], number>(
          'SELECT ms FROM watch_time WHERE user_id = ? AND day = ?',
        )
        .pluck()
        .get(userId, day) ?? 0,
    addWatchedMs(userId: string, day: string, ms: number) {
      db.prepare(
        `INSERT INTO watch_time VALUES (?, ?, ?)
         ON CONFLICT (user_id, day) DO UPDATE SET ms = ms + excluded.ms`,
      ).run(userId, day, ms);
    },
    remove: (id: string) =>
      db.prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0,

    createSession(
      input: Omit<SessionRow, 'id' | 'created_at' | 'last_seen_at'>,
    ): SessionRow {
      const now = Date.now();
      const row: SessionRow = {
        ...input,
        id: newId(),
        created_at: now,
        last_seen_at: now,
      };
      db.transaction(() => {
        // Ein Gerät hält je Konto nur eine Anmeldung.
        db.prepare(
          'DELETE FROM sessions WHERE device_id = ? AND user_id = ? AND kind = ?',
        ).run(row.device_id, row.user_id, row.kind);
        db.prepare(
          `INSERT INTO sessions VALUES (@token_hash, @id, @user_id, @kind, @client,
           @device_name, @device_id, @app_version, @created_at, @last_seen_at, @remote_ip)`,
        ).run(row);
        db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(
          now,
          row.user_id,
        );
      })();
      return row;
    },
    findSession: (tokenHash: string): SessionRow | undefined =>
      bySession.get(tokenHash),
    listSessions: (userId?: string): SessionRow[] =>
      userId
        ? db
            .prepare<[string], SessionRow>(
              'SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC',
            )
            .all(userId)
        : db
            .prepare<[], SessionRow>(
              'SELECT * FROM sessions ORDER BY last_seen_at DESC',
            )
            .all(),
    touchSession(row: SessionRow, ip: string | null) {
      const now = Date.now();
      db.prepare(
        'UPDATE sessions SET last_seen_at = ?, remote_ip = ? WHERE token_hash = ?',
      ).run(now, ip, row.token_hash);
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(
        now,
        row.user_id,
      );
    },
    deleteSession: (tokenHash: string) =>
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash),
    deleteSessionById: (id: string, userId?: string) =>
      db
        .prepare(
          'DELETE FROM sessions WHERE id = @id AND (@userId IS NULL OR user_id = @userId)',
        )
        .run({ id, userId: userId ?? null }).changes > 0,
    deleteSessionsOf: (userId: string, exceptHash = '') =>
      db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
        .run(userId, exceptHash),
    pruneSessions: (before: number) =>
      db.prepare('DELETE FROM sessions WHERE last_seen_at < ?').run(before),
  };
}

export function createSettingsRepo(db: Sqlite) {
  const read = db
    .prepare<[string], string>('SELECT value FROM settings WHERE key = ?')
    .pluck();
  return {
    get<T>(key: string, fallback: T): T {
      const raw = read.get(key);
      if (raw === undefined) return fallback;
      return JSON.parse(raw) as T;
    },
    set(key: string, value: unknown) {
      db.prepare(
        'INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(key, JSON.stringify(value));
    },
  };
}
