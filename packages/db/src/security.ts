/** Zweiter Faktor der Konten und Einladungen. */
import type { Sqlite } from './connection.js';
import type { InviteRow, TotpRow } from './rows.js';

export function createTotpRepo(db: Sqlite) {
  const byUser = db.prepare<[string], TotpRow>(
    'SELECT * FROM user_totp WHERE user_id = ?',
  );
  const clearCodes = (userId: string) =>
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
  const saveCodes = (userId: string, hashes: readonly string[]) => {
    clearCodes(userId);
    const insert = db.prepare('INSERT INTO recovery_codes VALUES (?, ?)');
    for (const hash of hashes) insert.run(userId, hash);
  };
  return {
    get: (userId: string) => byUser.get(userId),
    /** Konten mit eingeschaltetem zweiten Faktor. */
    enabledUsers: (): Set<string> =>
      new Set(
        db
          .prepare<[], string>(
            'SELECT user_id FROM user_totp WHERE enabled_at IS NOT NULL',
          )
          .pluck()
          .all(),
      ),
    /** Merkt ein neues, noch unbestätigtes Geheimnis; ein aktives bleibt. */
    begin(userId: string, secret: string) {
      db.prepare(
        `INSERT INTO user_totp (user_id, secret) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET secret = excluded.secret, last_step = 0
         WHERE enabled_at IS NULL`,
      ).run(userId, secret);
    },
    enable(userId: string, step: number, codeHashes: readonly string[]) {
      db.transaction(() => {
        db.prepare(
          'UPDATE user_totp SET enabled_at = ?, last_step = ? WHERE user_id = ?',
        ).run(Date.now(), step, userId);
        saveCodes(userId, codeHashes);
      })();
    },
    /** Verbraucht ein Zeitfenster; false, wenn es schon benutzt ist. */
    useStep: (userId: string, step: number): boolean =>
      db
        .prepare(
          'UPDATE user_totp SET last_step = ? WHERE user_id = ? AND last_step < ?',
        )
        .run(step, userId, step).changes > 0,
    /** Verbraucht einen Wiederherstellungscode. */
    useRecoveryCode: (userId: string, hash: string): boolean =>
      db
        .prepare(
          'DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?',
        )
        .run(userId, hash).changes > 0,
    recoveryLeft: (userId: string): number =>
      db
        .prepare<[string], number>(
          'SELECT COUNT(*) FROM recovery_codes WHERE user_id = ?',
        )
        .pluck()
        .get(userId) ?? 0,
    replaceRecoveryCodes: (userId: string, hashes: readonly string[]) => {
      db.transaction(() => {
        saveCodes(userId, hashes);
      })();
    },
    remove(userId: string) {
      db.transaction(() => {
        clearCodes(userId);
        db.prepare('DELETE FROM user_totp WHERE user_id = ?').run(userId);
      })();
    },
  };
}

export function createInviteRepo(db: Sqlite) {
  return {
    create(input: Omit<InviteRow, 'used_at' | 'used_by'>) {
      db.prepare(
        `INSERT INTO invites (id, token_hash, created_by, rights, created_at, expires_at)
         VALUES (@id, @token_hash, @created_by, @rights, @created_at, @expires_at)`,
      ).run(input);
    },
    /** Neueste zuerst; abgelaufene, nie benutzte verschwinden dabei. */
    list(): InviteRow[] {
      db.prepare(
        'DELETE FROM invites WHERE used_at IS NULL AND expires_at <= ?',
      ).run(Date.now());
      return db
        .prepare<[], InviteRow>(
          'SELECT * FROM invites ORDER BY created_at DESC, rowid DESC',
        )
        .all();
    },
    /** Nur offene, noch gültige Einladungen. */
    findOpen: (tokenHash: string): InviteRow | undefined =>
      db
        .prepare<[string, number], InviteRow>(
          'SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
        )
        .get(tokenHash, Date.now()),
    /** Löst ein; false, wenn inzwischen jemand anderes schneller war. */
    claim: (id: string, userId: string): boolean =>
      db
        .prepare(
          `UPDATE invites SET used_at = @now, used_by = @userId
           WHERE id = @id AND used_at IS NULL AND expires_at > @now`,
        )
        .run({ id, userId, now: Date.now() }).changes > 0,
    remove: (id: string) =>
      db.prepare('DELETE FROM invites WHERE id = ?').run(id).changes > 0,
  };
}
