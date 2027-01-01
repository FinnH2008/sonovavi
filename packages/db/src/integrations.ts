import { newId, type ApiKeyScope, type WebhookEvent } from '@sonovavi/core';
import type { Sqlite } from './connection.js';

export interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  token_hash: string;
  prefix: string;
  scope: ApiKeyScope;
  created_at: number;
  last_used_at: number | null;
}

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  secret: string | null;
  events: WebhookEvent[];
  enabled: boolean;
  createdAt: number;
  lastAt: number | null;
  lastOk: boolean | null;
  lastMessage: string | null;
}

interface RawWebhook {
  id: string;
  name: string;
  url: string;
  secret: string | null;
  events: string;
  enabled: number;
  created_at: number;
  last_at: number | null;
  last_ok: number | null;
  last_message: string | null;
}

const webhook = (row: RawWebhook): WebhookRow => ({
  id: row.id,
  name: row.name,
  url: row.url,
  secret: row.secret,
  events: JSON.parse(row.events) as WebhookEvent[],
  enabled: row.enabled === 1,
  createdAt: row.created_at,
  lastAt: row.last_at,
  lastOk: row.last_ok === null ? null : row.last_ok === 1,
  lastMessage: row.last_message,
});

/** Ältere Hinweise räumt das nächste Eintragen weg. */
const NOTICE_MS = 90 * 86_400_000;

export interface NoticeRow {
  item_id: string;
  created_at: number;
  read_at: number | null;
}

export function createApiKeyRepo(db: Sqlite) {
  return {
    list: (): ApiKeyRow[] =>
      db
        .prepare<[], ApiKeyRow>(
          'SELECT * FROM api_keys ORDER BY created_at DESC, id',
        )
        .all(),
    findByHash: (hash: string) =>
      db
        .prepare<[string], ApiKeyRow>(
          'SELECT * FROM api_keys WHERE token_hash = ?',
        )
        .get(hash),
    create(
      input: Pick<
        ApiKeyRow,
        'user_id' | 'name' | 'token_hash' | 'prefix' | 'scope'
      >,
    ): ApiKeyRow {
      const row: ApiKeyRow = {
        ...input,
        id: newId(),
        created_at: Date.now(),
        last_used_at: null,
      };
      db.prepare(
        `INSERT INTO api_keys VALUES (@id, @user_id, @name, @token_hash, @prefix,
         @scope, @created_at, @last_used_at)`,
      ).run(row);
      return row;
    },
    touch: (id: string) =>
      db
        .prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
        .run(Date.now(), id),
    remove: (id: string) =>
      db.prepare('DELETE FROM api_keys WHERE id = ?').run(id).changes > 0,
  };
}

export function createWebhookRepo(db: Sqlite) {
  const get = (id: string): WebhookRow | undefined => {
    const row = db
      .prepare<[string], RawWebhook>('SELECT * FROM webhooks WHERE id = ?')
      .get(id);
    return row && webhook(row);
  };
  const write = (row: WebhookRow) => ({
    id: row.id,
    name: row.name,
    url: row.url,
    secret: row.secret,
    events: JSON.stringify(row.events),
    enabled: row.enabled ? 1 : 0,
  });
  return {
    get,
    list: (): WebhookRow[] =>
      db
        .prepare<[], RawWebhook>(
          'SELECT * FROM webhooks ORDER BY created_at, id',
        )
        .all()
        .map(webhook),
    create(
      input: Pick<WebhookRow, 'name' | 'url' | 'secret' | 'events' | 'enabled'>,
    ): WebhookRow {
      const id = newId();
      db.prepare(
        `INSERT INTO webhooks (id, name, url, secret, events, enabled, created_at)
         VALUES (@id, @name, @url, @secret, @events, @enabled, @created_at)`,
      ).run({
        ...write({ ...input, id } as WebhookRow),
        created_at: Date.now(),
      });
      return get(id) as WebhookRow;
    },
    save(row: WebhookRow) {
      db.prepare(
        `UPDATE webhooks SET name = @name, url = @url, secret = @secret,
         events = @events, enabled = @enabled WHERE id = @id`,
      ).run(write(row));
    },
    record(id: string, ok: boolean, message: string) {
      db.prepare(
        'UPDATE webhooks SET last_at = ?, last_ok = ?, last_message = ? WHERE id = ?',
      ).run(Date.now(), ok ? 1 : 0, message, id);
    },
    remove: (id: string) =>
      db.prepare('DELETE FROM webhooks WHERE id = ?').run(id).changes > 0,
  };
}

export function createNoticeRepo(db: Sqlite) {
  return {
    /**
     * Merkt neue Folgen für alle vor, die ihre Serie schauen oder auf der
     * Merkliste haben. Ob jemand sie sehen darf, entscheidet erst das Lesen.
     * Liefert die Konten, für die etwas dazukam.
     */
    addEpisodes(itemIds: readonly string[], now = Date.now()): string[] {
      if (!itemIds.length) return [];
      return db.transaction(() => {
        db.prepare('DELETE FROM notices WHERE created_at < ?').run(
          now - NOTICE_MS,
        );
        const rows = db
          .prepare<[{ ids: string; now: number }], { user_id: string }>(
            `WITH fresh AS (
               SELECT id, series_id FROM items
               WHERE type = 'episode' AND id IN (SELECT value FROM json_each(@ids))
             ),
             follows AS (
               SELECT ud.user_id, s.series_id FROM (SELECT DISTINCT series_id FROM fresh) s
               JOIN items w ON w.id = s.series_id OR w.series_id = s.series_id
               JOIN user_data ud ON ud.item_id = w.id
               WHERE (w.id = s.series_id AND ud.favorite = 1)
                  OR (w.type = 'episode' AND (ud.played = 1 OR ud.position_ms > 0 OR ud.play_count > 0))
               GROUP BY ud.user_id, s.series_id
             )
             INSERT INTO notices (user_id, item_id, created_at)
             SELECT f.user_id, n.id, @now FROM fresh n JOIN follows f ON f.series_id = n.series_id
             WHERE true
             ON CONFLICT DO NOTHING
             RETURNING user_id`,
          )
          .all({ ids: JSON.stringify(itemIds), now });
        return [...new Set(rows.map((row) => row.user_id))];
      })();
    },
    ofUser: (userId: string): NoticeRow[] =>
      db
        .prepare<[string], NoticeRow>(
          `SELECT item_id, created_at, read_at FROM notices WHERE user_id = ?
           ORDER BY created_at DESC, item_id`,
        )
        .all(userId),
    markRead: (userId: string) =>
      db
        .prepare(
          'UPDATE notices SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
        )
        .run(Date.now(), userId),
    /** Ohne Serie: alle. */
    dismiss: (userId: string, seriesId?: string) =>
      db
        .prepare(
          `DELETE FROM notices WHERE user_id = @userId AND (@seriesId IS NULL
           OR item_id IN (SELECT id FROM items WHERE series_id = @seriesId))`,
        )
        .run({ userId, seriesId: seriesId ?? null }),
  };
}
