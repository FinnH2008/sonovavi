import { newId, RESUME_MIN_MS, WATCHED_RATIO } from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import type { PlayRow } from './rows.js';

export interface UserDataRow {
  user_id: string;
  item_id: string;
  position_ms: number;
  played: number;
  play_count: number;
  last_played_at: number | null;
  favorite: number;
  favorite_at: number | null;
  stars: number | null;
  audio_index: number | null;
  subtitle_index: number | null;
  continue_hidden: number;
}

export interface HistoryFilter {
  userId?: string;
  from?: number;
  to?: number;
}

export interface HistoryRow {
  id: string;
  user_id: string;
  user_name: string;
  user_color: string;
  item_id: string;
  title: string;
  series_title: string | null;
  season_number: number | null;
  number: number | null;
  started_at: number;
  ended_at: number;
  watched_ms: number;
  completed: number;
  client: string;
  device: string;
  method: string;
}

const IN_RANGE =
  '(@userId IS NULL OR p.user_id = @userId) AND p.ended_at BETWEEN @from AND @to';
const bind = (filter: HistoryFilter) => ({
  userId: filter.userId ?? null,
  from: filter.from ?? 0,
  to: filter.to ?? Number.MAX_SAFE_INTEGER,
});

export function createWatchRepo(db: Sqlite) {
  const ensure = db.prepare(
    'INSERT INTO user_data (user_id, item_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
  );
  /** Bei Serien und Staffeln sind alle Folgen gemeint. */
  const leaves = (itemId: string): string[] => {
    const episodes = db
      .prepare<[string, string], string>(
        `SELECT id FROM items WHERE type = 'episode' AND (series_id = ? OR parent_id = ?)`,
      )
      .pluck()
      .all(itemId, itemId);
    return episodes.length ? episodes : [itemId];
  };
  /** Wieder abgespielt: Titel und Serie gehören zurück in „Weiterschauen“. */
  const unhide = (userId: string, itemId: string) => {
    db.prepare(
      `UPDATE user_data SET continue_hidden = 0 WHERE user_id = ?
       AND item_id IN (?, (SELECT series_id FROM items WHERE id = ?))`,
    ).run(userId, itemId, itemId);
  };
  return {
    get: (userId: string, itemId: string) =>
      db
        .prepare<[string, string], UserDataRow>(
          'SELECT * FROM user_data WHERE user_id = ? AND item_id = ?',
        )
        .get(userId, itemId),

    /** Schreibt einen übernommenen Stand; die Regeln dazu kennt der Aufrufer. */
    putState(
      state: Pick<
        UserDataRow,
        | 'user_id'
        | 'item_id'
        | 'position_ms'
        | 'played'
        | 'play_count'
        | 'last_played_at'
        | 'favorite'
        | 'favorite_at'
        | 'stars'
      >,
    ) {
      ensure.run(state.user_id, state.item_id);
      db.prepare(
        `UPDATE user_data SET position_ms = @position_ms, played = @played,
         play_count = @play_count, last_played_at = @last_played_at,
         favorite = @favorite, favorite_at = @favorite_at, stars = @stars
         WHERE user_id = @user_id AND item_id = @item_id`,
      ).run(state);
    },
    /** Nach neuem Fortschritt zurück in „Weiterschauen“. */
    unhide,

    setPlayed(userId: string, itemId: string, played: boolean, at?: number) {
      db.transaction(() => {
        for (const id of leaves(itemId)) {
          ensure.run(userId, id);
          db.prepare(
            played
              ? `UPDATE user_data SET played = 1, position_ms = 0, play_count = MAX(play_count, 1),
                 last_played_at = ? WHERE user_id = ? AND item_id = ?`
              : `UPDATE user_data SET played = 0, position_ms = 0, play_count = 0,
                 last_played_at = NULLIF(?, last_played_at) WHERE user_id = ? AND item_id = ?`,
          ).run(played ? (at ?? Date.now()) : null, userId, id);
          if (played) unhide(userId, id);
        }
      })();
    },
    setFavorite(userId: string, itemId: string, favorite: boolean) {
      ensure.run(userId, itemId);
      db.prepare(
        'UPDATE user_data SET favorite = ?, favorite_at = ? WHERE user_id = ? AND item_id = ?',
      ).run(favorite ? 1 : 0, favorite ? Date.now() : null, userId, itemId);
    },
    setStars(userId: string, itemId: string, stars: number | null) {
      ensure.run(userId, itemId);
      db.prepare(
        'UPDATE user_data SET stars = ? WHERE user_id = ? AND item_id = ?',
      ).run(stars, userId, itemId);
    },
    setTracks(
      userId: string,
      itemId: string,
      audio: number | null,
      subtitle: number | null,
    ) {
      ensure.run(userId, itemId);
      db.prepare(
        'UPDATE user_data SET audio_index = ?, subtitle_index = ? WHERE user_id = ? AND item_id = ?',
      ).run(audio, subtitle, userId, itemId);
    },

    /**
     * Merkt sich die Stelle. Nahe am Ende (oder ab dem Abspann) gilt der
     * Film als gesehen. Liefert, ob er gerade zu Ende ging.
     */
    saveProgress(input: {
      userId: string;
      itemId: string;
      positionMs: number;
      durationMs: number;
      creditsStartMs?: number;
      final: boolean;
    }): { finished: boolean } {
      const { userId, itemId, positionMs, durationMs } = input;
      ensure.run(userId, itemId);
      if (positionMs > 0) unhide(userId, itemId);
      const doneAt = Math.min(
        input.creditsStartMs ?? Number.POSITIVE_INFINITY,
        durationMs * WATCHED_RATIO,
      );
      const finished = durationMs > 0 && positionMs >= doneAt;
      const now = Date.now();
      if (finished) {
        const before = this.get(userId, itemId);
        db.prepare(
          `UPDATE user_data SET played = 1, last_played_at = ?,
           position_ms = CASE WHEN ? THEN 0 ELSE ? END,
           play_count = play_count + CASE WHEN played = 0 OR position_ms > 0 THEN 1 ELSE 0 END
           WHERE user_id = ? AND item_id = ?`,
        ).run(now, input.final ? 1 : 0, 0, userId, itemId);
        return {
          finished: before?.played !== 1 || (before?.position_ms ?? 0) > 0,
        };
      }
      const minimum = Math.min(RESUME_MIN_MS, durationMs * 0.05);
      db.prepare(
        'UPDATE user_data SET position_ms = ?, last_played_at = ? WHERE user_id = ? AND item_id = ?',
      ).run(
        positionMs >= minimum ? Math.round(positionMs) : 0,
        now,
        userId,
        itemId,
      );
      return { finished: false };
    },

    // Weiterschauen ---------------------------------------------------------
    /**
     * Nimmt einen Titel aus der Reihe, Stelle und Gesehen bleiben. Bei einer
     * Folge verschwindet auch der Vorschlag der Serie.
     */
    hideFromContinue(userId: string, itemId: string) {
      const seriesId = db
        .prepare<[string], string | null>(
          'SELECT series_id FROM items WHERE id = ?',
        )
        .pluck()
        .get(itemId);
      db.transaction(() => {
        for (const id of [itemId, seriesId]) {
          if (!id) continue;
          ensure.run(userId, id);
          db.prepare(
            'UPDATE user_data SET continue_hidden = 1 WHERE user_id = ? AND item_id = ?',
          ).run(userId, id);
        }
      })();
    },
    resumeIds: (userId: string, limit: number): string[] =>
      db
        .prepare<[string, number], string>(
          `SELECT u.item_id FROM user_data u JOIN items i ON i.id = u.item_id
           WHERE u.user_id = ? AND u.position_ms > 0 AND u.continue_hidden = 0 AND i.type IN ('movie', 'episode', 'video')
           ORDER BY u.last_played_at DESC LIMIT ?`,
        )
        .pluck()
        .all(userId, limit),
    /**
     * Je Serie die erste ungesehene Folge nach der zuletzt gesehenen. Aus
     * „Weiterschauen“ entfernte Serien fehlen, außer man fragt nach genau einer:
     * Auf ihrer Seite soll es weitergehen.
     */
    nextUp(
      userId: string,
      limit: number,
      seriesId?: string,
    ): { id: string; last_played_at: number }[] {
      return db
        .prepare<
          [Record<string, unknown>],
          { id: string; last_played_at: number }
        >(
          `WITH seen AS (
             SELECT e.series_id, u.last_played_at, e.season_number * 100000 + e.number AS ord,
               ROW_NUMBER() OVER (PARTITION BY e.series_id ORDER BY u.last_played_at DESC, e.season_number DESC, e.number DESC) AS rn
             FROM user_data u JOIN items e ON e.id = u.item_id
             WHERE u.user_id = @userId AND e.type = 'episode' AND u.played = 1 AND e.season_number > 0
               AND (@seriesId IS NULL OR e.series_id = @seriesId)
           )
           SELECT (SELECT n.id FROM items n
                   LEFT JOIN user_data nu ON nu.item_id = n.id AND nu.user_id = @userId
                   WHERE n.series_id = seen.series_id AND n.type = 'episode' AND n.season_number > 0
                     AND n.season_number * 100000 + n.number > seen.ord AND COALESCE(nu.played, 0) = 0
                     AND EXISTS (SELECT 1 FROM files f WHERE f.item_id = n.id AND f.missing_since IS NULL)
                   ORDER BY n.season_number, n.number LIMIT 1) AS id, seen.last_played_at
           FROM seen WHERE rn = 1
             AND (@seriesId IS NOT NULL OR NOT EXISTS (
               SELECT 1 FROM user_data h WHERE h.user_id = @userId
                 AND h.item_id = seen.series_id AND h.continue_hidden = 1))
           ORDER BY seen.last_played_at DESC`,
        )
        .all({ userId, seriesId: seriesId ?? null })
        .filter((row) => row.id)
        .slice(0, limit);
    },
    firstEpisode: (seriesId: string): string | undefined =>
      db
        .prepare<[string], string>(
          `SELECT id FROM items WHERE series_id = ? AND type = 'episode'
           ORDER BY season_number = 0, season_number, number LIMIT 1`,
        )
        .pluck()
        .get(seriesId),
    neighbours(episodeId: string): { previous?: string; next?: string } {
      const row = db
        .prepare<
          [string],
          { series_id: string; season_number: number; number: number }
        >('SELECT series_id, season_number, number FROM items WHERE id = ?')
        .get(episodeId);
      if (!row?.series_id) return {};
      const find = (op: '<' | '>', dir: 'ASC' | 'DESC') =>
        db
          .prepare<[string, number], string>(
            `SELECT i.id FROM items i WHERE i.series_id = ? AND i.type = 'episode'
             AND i.season_number * 100000 + i.number ${op} ?
             AND EXISTS (SELECT 1 FROM files f WHERE f.item_id = i.id AND f.missing_since IS NULL)
             ORDER BY i.season_number ${dir}, i.number ${dir} LIMIT 1`,
          )
          .pluck()
          .get(row.series_id, row.season_number * 100_000 + row.number);
      const previous = find('<', 'DESC');
      const next = find('>', 'ASC');
      return { ...(previous && { previous }), ...(next && { next }) };
    },

    // Filmtagebuch ----------------------------------------------------------
    savePlay(play: Omit<PlayRow, 'id' | 'note'> & { id?: string }): string {
      const id = play.id ?? newId();
      db.prepare(
        `INSERT INTO plays (id, user_id, item_id, started_at, ended_at, watched_ms, completed, client, device, method)
         VALUES (@id, @user_id, @item_id, @started_at, @ended_at, @watched_ms, @completed, @client, @device, @method)
         ON CONFLICT(id) DO UPDATE SET ended_at = excluded.ended_at, watched_ms = excluded.watched_ms,
           completed = MAX(completed, excluded.completed), method = excluded.method`,
      ).run({ ...play, id });
      return id;
    },
    diary: (userId: string, limit: number, offset = 0): PlayRow[] =>
      db
        .prepare<[string, number, number], PlayRow>(
          `SELECT * FROM plays WHERE user_id = ? AND completed = 1 ORDER BY ended_at DESC LIMIT ? OFFSET ?`,
        )
        .all(userId, limit, offset),
    playYears: (userId: string): number[] =>
      db
        .prepare<[string], number>(
          `SELECT DISTINCT CAST(strftime('%Y', ended_at / 1000, 'unixepoch', 'localtime') AS INTEGER)
           FROM plays WHERE user_id = ? ORDER BY 1 DESC`,
        )
        .pluck()
        .all(userId),
    getPlay: (id: string, userId: string) =>
      db
        .prepare<[string, string], PlayRow>(
          'SELECT * FROM plays WHERE id = ? AND user_id = ?',
        )
        .get(id, userId),
    setNote: (id: string, userId: string, note: string | null) =>
      db
        .prepare('UPDATE plays SET note = ? WHERE id = ? AND user_id = ?')
        .run(note, id, userId).changes > 0,
    removePlay: (id: string, userId: string) =>
      db
        .prepare('DELETE FROM plays WHERE id = ? AND user_id = ?')
        .run(id, userId).changes > 0,
    // Verlauf aller Konten (nur Verwaltung) ------------------------------------
    /** Wählt die Spalten einzeln: Notizen bleiben privat. */
    history(filter: HistoryFilter, limit: number, offset: number) {
      return db
        .prepare<[Record<string, unknown>], HistoryRow>(
          `SELECT p.id, p.user_id, u.name AS user_name, u.color AS user_color,
             p.item_id, i.title, s.title AS series_title, i.season_number, i.number,
             p.started_at, p.ended_at, p.watched_ms, p.completed, p.client, p.device, p.method
           FROM plays p JOIN users u ON u.id = p.user_id JOIN items i ON i.id = p.item_id
           LEFT JOIN items s ON s.id = i.series_id
           WHERE ${IN_RANGE} ORDER BY p.ended_at DESC, p.id LIMIT @limit OFFSET @offset`,
        )
        .all({ ...bind(filter), limit, offset });
    },
    historyStats(filter: HistoryFilter) {
      const values = bind(filter);
      const sums =
        'COUNT(*) AS plays, COALESCE(SUM(p.watched_ms), 0) AS watched_ms';
      const totals = db
        .prepare<
          [Record<string, unknown>],
          { plays: number; watched_ms: number }
        >(`SELECT ${sums} FROM plays p WHERE ${IN_RANGE}`)
        .get(values) ?? { plays: 0, watched_ms: 0 };
      const accounts = db
        .prepare<
          [Record<string, unknown>],
          {
            user_id: string;
            name: string;
            color: string;
            plays: number;
            watched_ms: number;
          }
        >(
          `SELECT u.id AS user_id, u.name, u.color, ${sums} FROM plays p
           JOIN users u ON u.id = p.user_id WHERE ${IN_RANGE}
           GROUP BY u.id ORDER BY watched_ms DESC, plays DESC`,
        )
        .all(values);
      const titles = db
        .prepare<
          [Record<string, unknown>],
          { id: string; title: string; plays: number; watched_ms: number }
        >(
          `SELECT t.id, t.title, ${sums} FROM plays p JOIN items i ON i.id = p.item_id
           JOIN items t ON t.id = COALESCE(i.series_id, i.id)
           WHERE ${IN_RANGE} AND i.type <> 'extra'
           GROUP BY t.id ORDER BY plays DESC, watched_ms DESC LIMIT 10`,
        )
        .all(values);
      const days = db
        .prepare<
          [Record<string, unknown>],
          { day: string; plays: number; watched_ms: number }
        >(
          `SELECT strftime('%Y-%m-%d', p.ended_at / 1000, 'unixepoch', 'localtime') AS day, ${sums}
           FROM plays p WHERE ${IN_RANGE} GROUP BY day ORDER BY day`,
        )
        .all(values);
      return { ...totals, accounts, titles, days };
    },

    stats(userId: string, from: number, to: number) {
      const range = [userId, from, to] as const;
      const totals = db
        .prepare<unknown[], { count: number; watched_ms: number }>(
          `SELECT COUNT(*) FILTER (WHERE completed = 1) AS count, COALESCE(SUM(watched_ms), 0) AS watched_ms
           FROM plays WHERE user_id = ? AND ended_at BETWEEN ? AND ?`,
        )
        .get(...range) ?? { count: 0, watched_ms: 0 };
      const months = db
        .prepare<
          unknown[],
          { month: string; count: number; watched_ms: number }
        >(
          `SELECT strftime('%Y-%m', ended_at / 1000, 'unixepoch', 'localtime') AS month,
             COUNT(*) FILTER (WHERE completed = 1) AS count, SUM(watched_ms) AS watched_ms
           FROM plays WHERE user_id = ? AND ended_at BETWEEN ? AND ? GROUP BY month ORDER BY month`,
        )
        .all(...range);
      const genres = db
        .prepare<unknown[], { name: string; count: number }>(
          `SELECT t.name, COUNT(*) AS count FROM plays p JOIN items i ON i.id = p.item_id
           JOIN item_tags it ON it.item_id = COALESCE(i.series_id, i.id) JOIN tags t ON t.id = it.tag_id AND t.kind = 'genre'
           WHERE p.user_id = ? AND p.ended_at BETWEEN ? AND ? GROUP BY t.id ORDER BY count DESC LIMIT 8`,
        )
        .all(...range);
      const people = db
        .prepare<
          unknown[],
          { id: string; name: string; kind: string; count: number }
        >(
          `SELECT pe.id, pe.name, c.kind, COUNT(DISTINCT p.item_id) AS count FROM plays p
           JOIN items i ON i.id = p.item_id JOIN credits c ON c.item_id = COALESCE(i.series_id, i.id) AND c.kind IN ('actor', 'director')
           JOIN people pe ON pe.id = c.person_id
           WHERE p.user_id = ? AND p.ended_at BETWEEN ? AND ? AND p.completed = 1
           GROUP BY pe.id, c.kind ORDER BY count DESC, MIN(c.position) LIMIT 10`,
        )
        .all(...range);
      return { ...totals, months, genres, people };
    },
  };
}
