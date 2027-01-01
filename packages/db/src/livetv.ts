import { newId, stableId, type RecordingStatus } from '@sonovavi/core';
import type { Sqlite } from './connection.js';

export interface LiveSourceRow {
  id: string;
  name: string;
  kind: 'm3u' | 'hdhomerun';
  url: string;
  guide_url: string | null;
  tuners: number;
  created_at: number;
  refreshed_at: number | null;
  error: string | null;
}

export interface ChannelRow {
  id: string;
  source_id: string;
  position: number;
  name: string;
  number: string | null;
  logo: string | null;
  group_name: string | null;
  url: string;
}

export interface ProgramRow {
  channel_id: string;
  start_ms: number;
  end_ms: number;
  title: string;
  subtitle: string | null;
  description: string | null;
}

export interface RuleRow {
  id: string;
  title: string;
  channel_id: string | null;
  user_id: string | null;
  created_at: number;
}

export interface RecordingRow {
  id: string;
  channel_id: string | null;
  channel_name: string;
  rule_id: string | null;
  user_id: string | null;
  title: string;
  subtitle: string | null;
  start_ms: number;
  end_ms: number;
  status: RecordingStatus;
  file: string | null;
  error: string | null;
  created_at: number;
}

/** Ein Sender, wie ihn die Quelle liefert. `key` bleibt über Abrufe gleich. */
export type ChannelInput = Omit<ChannelRow, 'id' | 'source_id' | 'position'> & {
  key: string;
};

export function createLiveTvRepo(db: Sqlite) {
  const all = <T>(sql: string, ...args: unknown[]): T[] =>
    db.prepare(sql).all(...args) as T[];
  const one = <T>(sql: string, ...args: unknown[]): T | undefined =>
    db.prepare(sql).get(...args) as T | undefined;
  const run = (sql: string, ...args: unknown[]) =>
    db.prepare(sql).run(...args).changes;

  const patch = (table: string, id: string, values: object) => {
    const keys = Object.keys(values);
    if (!keys.length) return;
    run(
      `UPDATE ${table} SET ${keys.map((key) => `${key} = @${key}`).join(', ')} WHERE id = @id`,
      { ...values, id },
    );
  };

  return {
    // Quellen
    sources: () =>
      all<LiveSourceRow>('SELECT * FROM livetv_sources ORDER BY created_at'),
    source: (id: string) =>
      one<LiveSourceRow>('SELECT * FROM livetv_sources WHERE id = ?', id),
    createSource(
      input: Pick<
        LiveSourceRow,
        'name' | 'kind' | 'url' | 'guide_url' | 'tuners'
      >,
    ): LiveSourceRow {
      const row: LiveSourceRow = {
        ...input,
        id: newId(),
        created_at: Date.now(),
        refreshed_at: null,
        error: null,
      };
      run(
        `INSERT INTO livetv_sources VALUES (@id, @name, @kind, @url, @guide_url,
         @tuners, @created_at, @refreshed_at, @error)`,
        row,
      );
      return row;
    },
    updateSource: (id: string, values: Partial<LiveSourceRow>) =>
      patch('livetv_sources', id, values),
    removeSource: (id: string) =>
      run('DELETE FROM livetv_sources WHERE id = ?', id) > 0,

    // Sender
    channelCount: () =>
      one<{ n: number }>('SELECT COUNT(*) AS n FROM channels')?.n ?? 0,
    channelCountOf: (sourceId: string) =>
      one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM channels WHERE source_id = ?',
        sourceId,
      )?.n ?? 0,
    channels: (limit = -1, offset = 0) =>
      all<ChannelRow>(
        `SELECT c.* FROM channels c JOIN livetv_sources s ON s.id = c.source_id
         ORDER BY s.created_at, c.position LIMIT ? OFFSET ?`,
        limit,
        offset,
      ),
    channel: (id: string) =>
      one<ChannelRow>('SELECT * FROM channels WHERE id = ?', id),
    /** Übernimmt die Liste der Quelle; was fehlt, verschwindet. */
    replaceChannels(sourceId: string, input: ChannelInput[]): ChannelRow[] {
      return db.transaction(() => {
        const keep = new Set<string>();
        const write = db.prepare(
          `INSERT INTO channels VALUES (@id, @source_id, @position, @name, @number,
           @logo, @group_name, @url)
           ON CONFLICT (id) DO UPDATE SET position = @position, name = @name,
           number = @number, logo = @logo, group_name = @group_name, url = @url`,
        );
        input.forEach(({ key, ...channel }, position) => {
          let id = stableId('channel', `${sourceId}:${key}`);
          // Gleich benannte Sender zählen nach ihrer Reihenfolge.
          for (let n = 2; keep.has(id); n += 1) {
            id = stableId('channel', `${sourceId}:${key}:${n}`);
          }
          keep.add(id);
          write.run({ ...channel, id, source_id: sourceId, position });
        });
        for (const { id } of all<{ id: string }>(
          'SELECT id FROM channels WHERE source_id = ?',
          sourceId,
        )) {
          if (!keep.has(id)) run('DELETE FROM channels WHERE id = ?', id);
        }
        return all<ChannelRow>(
          'SELECT * FROM channels WHERE source_id = ? ORDER BY position',
          sourceId,
        );
      })();
    },

    // Programm
    replacePrograms(channelIds: string[], programs: ProgramRow[]) {
      db.transaction(() => {
        for (const id of channelIds) {
          run('DELETE FROM programs WHERE channel_id = ?', id);
        }
        const write = db.prepare(
          `INSERT OR IGNORE INTO programs VALUES (@channel_id, @start_ms, @end_ms,
           @title, @subtitle, @description)`,
        );
        for (const program of programs) write.run(program);
      })();
    },
    program: (channelId: string, startMs: number) =>
      one<ProgramRow>(
        'SELECT * FROM programs WHERE channel_id = ? AND start_ms = ?',
        channelId,
        startMs,
      ),
    /** Sendungen, die in den Zeitraum ragen. */
    programs: (channelId: string, fromMs: number, toMs: number) =>
      all<ProgramRow>(
        `SELECT * FROM programs WHERE channel_id = ? AND end_ms > ? AND start_ms < ?
         ORDER BY start_ms`,
        channelId,
        fromMs,
        toMs,
      ),
    /** Die laufende und die folgende Sendung. */
    upcoming: (channelId: string, now: number) =>
      all<ProgramRow>(
        `SELECT * FROM programs WHERE channel_id = ? AND end_ms > ?
         ORDER BY start_ms LIMIT 2`,
        channelId,
        now,
      ),
    titled: (title: string, channelId: string | null, after: number) =>
      all<ProgramRow>(
        `SELECT * FROM programs WHERE title = @title COLLATE NOCASE
         AND end_ms > @after AND (@channelId IS NULL OR channel_id = @channelId)
         ORDER BY start_ms`,
        { title, channelId, after },
      ),

    // Serienaufnahmen
    rules: () =>
      all<RuleRow>('SELECT * FROM recording_rules ORDER BY created_at'),
    rule: (id: string) =>
      one<RuleRow>('SELECT * FROM recording_rules WHERE id = ?', id),
    createRule(
      input: Pick<RuleRow, 'title' | 'channel_id' | 'user_id'>,
    ): RuleRow {
      const row = { ...input, id: newId(), created_at: Date.now() };
      run(
        `INSERT INTO recording_rules VALUES (@id, @title, @channel_id, @user_id,
         @created_at)`,
        row,
      );
      return row;
    },
    removeRule: (id: string) => {
      db.transaction(() => {
        run(
          "DELETE FROM recordings WHERE rule_id = ? AND status = 'scheduled'",
          id,
        );
        run('DELETE FROM recording_rules WHERE id = ?', id);
      })();
    },

    // Aufnahmen
    recordings: () =>
      all<RecordingRow>(
        'SELECT * FROM recordings ORDER BY start_ms, created_at',
      ),
    recording: (id: string) =>
      one<RecordingRow>('SELECT * FROM recordings WHERE id = ?', id),
    createRecording(
      input: Omit<
        RecordingRow,
        'id' | 'created_at' | 'status' | 'file' | 'error'
      >,
    ): RecordingRow {
      const row: RecordingRow = {
        ...input,
        id: newId(),
        status: 'scheduled',
        file: null,
        error: null,
        created_at: Date.now(),
      };
      run(
        `INSERT INTO recordings VALUES (@id, @channel_id, @channel_name, @rule_id,
         @user_id, @title, @subtitle, @start_ms, @end_ms, @status, @file, @error,
         @created_at)`,
        row,
      );
      return row;
    },
    updateRecording: (id: string, values: Partial<RecordingRow>) =>
      patch('recordings', id, values),
    removeRecording: (id: string) =>
      run('DELETE FROM recordings WHERE id = ?', id),
    /** Vor dem Neuplanen: Vorgemerktes aus Regeln fällt weg. */
    clearRuled: (after: number) =>
      run(
        `DELETE FROM recordings WHERE status = 'scheduled'
         AND rule_id IS NOT NULL AND start_ms > ?`,
        after,
      ),
  };
}
