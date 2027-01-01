import {
  newId,
  type Cue,
  type LightProfile,
  type MediaProbe,
  type SegmentKind,
  type SegmentSource,
} from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import { ftsQuery, type Viewer, ratingRules } from './items.js';
import type { LightRow, MediaFile, SegmentRow, TrickplayInfo } from './rows.js';

interface FileRow {
  id: string;
  item_id: string;
  path: string;
  size: number;
  mtime_ms: number;
  position: number;
  part: number | null;
  edition: string | null;
  quality: string | null;
  container: string;
  duration_ms: number;
  bitrate: number;
  width: number | null;
  height: number | null;
  dynamic_range: string | null;
  streams: string;
  chapters: string;
  probed_at: number | null;
  analyzed_at: number | null;
  analysis_error: string | null;
  missing_since: number | null;
  added_at: number;
  trashed_at: number | null;
  pinned: number;
}

const COLUMNS = `f.id, f.item_id, f.path, f.size, f.mtime_ms, f.position, f.part, f.edition,
  f.quality, f.container, f.duration_ms, f.bitrate, f.width, f.height, f.dynamic_range,
  f.streams, f.chapters, f.probed_at, f.analyzed_at, f.analysis_error, f.missing_since, f.added_at,
  f.trashed_at, f.pinned`;

const map = (row: FileRow): MediaFile => ({
  id: row.id,
  itemId: row.item_id,
  path: row.path,
  size: row.size,
  mtimeMs: row.mtime_ms,
  position: row.position,
  part: row.part,
  edition: row.edition,
  quality: row.quality,
  container: row.container,
  durationMs: row.duration_ms,
  bitrate: row.bitrate,
  width: row.width,
  height: row.height,
  dynamicRange: row.dynamic_range,
  streams: JSON.parse(row.streams) as MediaFile['streams'],
  chapters: JSON.parse(row.chapters) as MediaFile['chapters'],
  probedAt: row.probed_at,
  analyzedAt: row.analyzed_at,
  analysisError: row.analysis_error,
  missingSince: row.missing_since,
  addedAt: row.added_at,
  trashedAt: row.trashed_at,
  pinned: row.pinned === 1,
});

export interface QuoteHit {
  text: string;
  item_id: string;
  file_id: string;
  language: string;
  start_ms: number;
  end_ms: number;
}

export function createFileRepo(db: Sqlite) {
  const one = (sql: string, ...params: unknown[]) => {
    const row = db.prepare<unknown[], FileRow>(sql).get(...params);
    return row && map(row);
  };
  return {
    /** Dateien im Papierkorb gibt es für alle anderen nicht. */
    get: (id: string) =>
      one(
        `SELECT ${COLUMNS} FROM files f WHERE f.id = ? AND f.trashed_at IS NULL`,
        id,
      ),
    getByPath: (file: string) =>
      one(`SELECT ${COLUMNS} FROM files f WHERE f.path = ?`, file),
    /** Gleich große, verschwundene Datei: vermutlich nur umbenannt. */
    findMoved: (size: number, mtimeMs: number) =>
      one(
        `SELECT ${COLUMNS} FROM files f WHERE f.size = ? AND f.mtime_ms = ? AND f.missing_since IS NOT NULL
         AND f.trashed_at IS NULL`,
        size,
        mtimeMs,
      ),
    ofItem: (itemId: string): MediaFile[] =>
      db
        .prepare<[string], FileRow>(
          `SELECT ${COLUMNS} FROM files f WHERE f.item_id = ? AND f.missing_since IS NULL
           ORDER BY f.position, f.part, f.height DESC`,
        )
        .all(itemId)
        .map(map),
    ofItems(itemIds: readonly string[]): Map<string, MediaFile[]> {
      const result = new Map<string, MediaFile[]>();
      const rows = db
        .prepare<[string], FileRow>(
          `SELECT ${COLUMNS} FROM files f WHERE f.item_id IN (SELECT value FROM json_each(?))
           AND f.missing_since IS NULL ORDER BY f.position, f.part, f.height DESC`,
        )
        .all(JSON.stringify(itemIds));
      for (const row of rows) {
        const file = map(row);
        const list = result.get(file.itemId);
        if (list) list.push(file);
        else result.set(file.itemId, [file]);
      }
      return result;
    },
    listOfLibrary: (
      libraryId: string,
    ): {
      id: string;
      path: string;
      size: number;
      mtime_ms: number;
      probed_at: number | null;
      missing_since: number | null;
    }[] =>
      db
        .prepare<
          [string],
          {
            id: string;
            path: string;
            size: number;
            mtime_ms: number;
            probed_at: number | null;
            missing_since: number | null;
          }
        >(
          `SELECT f.id, f.path, f.size, f.mtime_ms, f.probed_at, f.missing_since FROM files f
           JOIN items i ON i.id = f.item_id WHERE i.library_id = ? AND f.trashed_at IS NULL`,
        )
        .all(libraryId),
    create(input: {
      itemId: string;
      path: string;
      size: number;
      mtimeMs: number;
      position?: number;
      part?: number;
      edition?: string;
      quality?: string;
    }): MediaFile {
      const id = newId();
      db.prepare(
        `INSERT INTO files (id, item_id, path, size, mtime_ms, position, part, edition, quality, added_at)
         VALUES (@id, @itemId, @path, @size, @mtimeMs,
           COALESCE(@position, (SELECT COUNT(*) FROM files WHERE item_id = @itemId)),
           @part, @edition, @quality, @now)`,
      ).run({
        id,
        itemId: input.itemId,
        path: input.path,
        size: input.size,
        mtimeMs: input.mtimeMs,
        position: input.position ?? null,
        part: input.part ?? null,
        edition: input.edition ?? null,
        quality: input.quality ?? null,
        now: Date.now(),
      });
      return this.get(id) as MediaFile;
    },
    relocate: (id: string, itemId: string, file: string) =>
      db
        .prepare(
          'UPDATE files SET item_id = ?, path = ?, missing_since = NULL WHERE id = ?',
        )
        .run(itemId, file, id),
    /** Datei hat sich geändert: alles Gemessene gilt nicht mehr. */
    invalidate: (id: string, size: number, mtimeMs: number) =>
      db
        .prepare(
          `UPDATE files SET size = ?, mtime_ms = ?, probed_at = NULL, analyzed_at = NULL,
           analysis_error = NULL, subtitles_indexed_at = NULL, fingerprint = NULL, missing_since = NULL WHERE id = ?`,
        )
        .run(size, mtimeMs, id),
    markMissing: (id: string, missing: boolean) =>
      db
        .prepare('UPDATE files SET missing_since = ? WHERE id = ?')
        .run(missing ? Date.now() : null, id),
    remove: (id: string) =>
      db.prepare('DELETE FROM files WHERE id = ?').run(id),
    /** Rang der Fassung; die beste steht nach dem Prüfen vorn. */
    setPosition: (id: string, position: number) =>
      db
        .prepare('UPDATE files SET position = ? WHERE id = ?')
        .run(position, id),
    saveProbe(id: string, probe: MediaProbe) {
      const video = probe.streams.find((stream) => stream.type === 'video');
      db.transaction(() => {
        db.prepare(
          `UPDATE files SET container = ?, duration_ms = ?, bitrate = ?, width = ?, height = ?,
           dynamic_range = ?, streams = ?, chapters = ?, probed_at = ? WHERE id = ?`,
        ).run(
          probe.container,
          probe.durationMs,
          probe.bitrate,
          video?.width ?? null,
          video?.height ?? null,
          video?.dynamicRange ?? null,
          JSON.stringify(probe.streams),
          JSON.stringify(probe.chapters),
          Date.now(),
          id,
        );
        db.prepare(
          `UPDATE items SET runtime_ms = ?, updated_at = ? WHERE id = (SELECT item_id FROM files WHERE id = ? AND position = 0)`,
        ).run(probe.durationMs, Date.now(), id);
      })();
    },
    saveStreams: (id: string, streams: MediaFile['streams']) =>
      db
        .prepare(
          'UPDATE files SET streams = ?, subtitles_indexed_at = NULL WHERE id = ?',
        )
        .run(JSON.stringify(streams), id),

    // Analyse ---------------------------------------------------------------
    nextForAnalysis: () =>
      one(
        `SELECT ${COLUMNS} FROM files f JOIN items i ON i.id = f.item_id
         WHERE f.analyzed_at IS NULL AND f.probed_at IS NOT NULL AND f.missing_since IS NULL AND f.duration_ms > 0
         ORDER BY CASE i.type WHEN 'movie' THEN 0 WHEN 'episode' THEN 1 ELSE 2 END, f.added_at DESC LIMIT 1`,
      ),
    analysisProgress: () =>
      db
        .prepare<[], { total: number; done: number; failed: number }>(
          `SELECT COUNT(*) AS total, COUNT(analyzed_at) AS done, COUNT(analysis_error) AS failed
           FROM files WHERE missing_since IS NULL AND duration_ms > 0`,
        )
        .get() ?? { total: 0, done: 0, failed: 0 },
    markAnalyzed: (id: string, error?: string) =>
      db
        .prepare(
          'UPDATE files SET analyzed_at = ?, analysis_error = ? WHERE id = ?',
        )
        .run(Date.now(), error ?? null, id),
    requeue: (id: string) =>
      db
        .prepare(
          'UPDATE files SET analyzed_at = NULL, analysis_error = NULL WHERE id = ?',
        )
        .run(id),
    saveLight(
      fileId: string,
      light: LightProfile,
      extra: {
        aspect?: number;
        keyframes?: Buffer;
        trickplay?: TrickplayInfo;
      },
    ) {
      db.prepare(
        `INSERT OR REPLACE INTO light VALUES (@file_id, @colors, @samples, @brightness, @warmth,
         @saturation, @tempo, @tempo_curve, @hue, @vector, @stinger_ms, @aspect, @keyframes, @trickplay)`,
      ).run({
        file_id: fileId,
        colors: Buffer.from(light.colors),
        samples: light.samples,
        brightness: light.brightness,
        warmth: light.warmth,
        saturation: light.saturation,
        tempo: light.tempo,
        tempo_curve: JSON.stringify(light.tempoCurve),
        hue: light.hue,
        vector: JSON.stringify(light.vector),
        stinger_ms: light.stingerMs ?? null,
        aspect: extra.aspect ?? null,
        keyframes: extra.keyframes ?? null,
        trickplay: extra.trickplay ? JSON.stringify(extra.trickplay) : null,
      });
    },
    light: (fileId: string) =>
      db
        .prepare<[string], LightRow>('SELECT * FROM light WHERE file_id = ?')
        .get(fileId),
    lightsOf(
      itemIds: readonly string[],
    ): Map<string, LightRow & { item_id: string }> {
      const rows = db
        .prepare<[string], LightRow & { item_id: string }>(
          `SELECT l.*, f.item_id FROM light l JOIN files f ON f.id = l.file_id
           WHERE f.item_id IN (SELECT value FROM json_each(?)) ORDER BY f.position DESC`,
        )
        .all(JSON.stringify(itemIds));
      return new Map(rows.map((row) => [row.item_id, row]));
    },
    trickplayOf(fileId: string): TrickplayInfo | undefined {
      const raw = db
        .prepare<[string], string | null>(
          'SELECT trickplay FROM light WHERE file_id = ?',
        )
        .pluck()
        .get(fileId);
      return raw ? (JSON.parse(raw) as TrickplayInfo) : undefined;
    },
    allVectors: (): { item_id: string; type: string; vector: string }[] =>
      db
        .prepare<[], { item_id: string; type: string; vector: string }>(
          `SELECT f.item_id, i.type, l.vector FROM light l JOIN files f ON f.id = l.file_id AND f.position = 0
           JOIN items i ON i.id = f.item_id WHERE i.type IN ('movie', 'video')`,
        )
        .all(),

    // Intro und Abspann -----------------------------------------------------
    segments: (fileId: string): SegmentRow[] =>
      db
        .prepare<[string], SegmentRow>(
          'SELECT * FROM segments WHERE file_id = ? ORDER BY start_ms',
        )
        .all(fileId),
    setSegment(
      fileId: string,
      kind: SegmentKind,
      startMs: number,
      endMs: number,
      source: SegmentSource,
    ) {
      // Von Hand gesetzte Marken überschreibt keine Messung.
      db.prepare(
        `INSERT INTO segments VALUES (?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET start_ms = excluded.start_ms, end_ms = excluded.end_ms, source = excluded.source
         WHERE segments.source <> 'manual' OR excluded.source = 'manual'`,
      ).run(fileId, kind, Math.round(startMs), Math.round(endMs), source);
    },
    removeSegment: (fileId: string, kind: SegmentKind) =>
      db
        .prepare('DELETE FROM segments WHERE file_id = ? AND kind = ?')
        .run(fileId, kind),
    saveFingerprint: (fileId: string, data: Buffer) =>
      db
        .prepare('UPDATE files SET fingerprint = ? WHERE id = ?')
        .run(data, fileId),
    seasonFingerprints: (
      seasonId: string,
    ): { id: string; fingerprint: Buffer | null; duration_ms: number }[] =>
      db
        .prepare<
          [string],
          { id: string; fingerprint: Buffer | null; duration_ms: number }
        >(
          `SELECT f.id, f.fingerprint, f.duration_ms FROM files f JOIN items e ON e.id = f.item_id
           WHERE e.parent_id = ? AND e.type = 'episode' AND f.missing_since IS NULL ORDER BY e.number`,
        )
        .all(seasonId),

    // Zitate ------------------------------------------------------------------
    nextForQuotes: () =>
      one(
        `SELECT ${COLUMNS} FROM files f WHERE f.subtitles_indexed_at IS NULL AND f.probed_at IS NOT NULL
         AND f.missing_since IS NULL LIMIT 1`,
      ),
    saveCues(
      fileId: string,
      itemId: string,
      language: string,
      cues: readonly Cue[],
    ) {
      const insert = db.prepare(
        'INSERT INTO cues (text, item_id, file_id, language, start_ms, end_ms) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const cue of cues) {
        insert.run(
          cue.text.replace(/\n/g, ' '),
          itemId,
          fileId,
          language,
          Math.round(cue.startMs),
          Math.round(cue.endMs),
        );
      }
    },
    clearCues: (fileId: string) =>
      db.prepare('DELETE FROM cues WHERE file_id = ?').run(fileId),
    markQuotesIndexed: (fileId: string) =>
      db
        .prepare('UPDATE files SET subtitles_indexed_at = ? WHERE id = ?')
        .run(Date.now(), fileId),
    quoteCount: (): number =>
      db.prepare<[], number>('SELECT COUNT(*) FROM cues').pluck().get() ?? 0,
    searchQuotes(search: string, viewer: Viewer, limit = 30): QuoteHit[] {
      const query = ftsQuery(search);
      if (!query) return [];
      const params: Record<string, unknown> = {
        query,
        limit,
        libraries: viewer.libraryIds ? JSON.stringify(viewer.libraryIds) : null,
      };
      let counter = 0;
      const rules = ratingRules(viewer, (value) => {
        const name = `r${(counter += 1)}`;
        params[name] = value;
        return `@${name}`;
      });
      return db
        .prepare<[Record<string, unknown>], QuoteHit>(
          `SELECT c.text, c.item_id, c.file_id, c.language, c.start_ms, c.end_ms
           FROM cues c JOIN items i ON i.id = c.item_id LEFT JOIN items s ON s.id = i.series_id
           WHERE cues MATCH @query
             AND (@libraries IS NULL OR i.library_id IN (SELECT value FROM json_each(@libraries)))
             ${rules.map((rule) => `AND ${rule}`).join(' ')}
           ORDER BY rank LIMIT @limit`,
        )
        .all(params);
    },
  };
}
