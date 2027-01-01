/** Vorab umgewandelte Fassungen. */
import {
  newId,
  type MediaStreamInfo,
  type VersionProfileId,
  type VersionStatus,
} from '@sonovavi/core';
import type { Sqlite } from './connection.js';

export interface VersionMeta {
  width: number;
  height: number;
  bitrate: number;
  durationMs: number;
  streams: MediaStreamInfo[];
  /** Spurnummern der Quelle, in der Reihenfolge der Tonspuren hier. */
  audio: number[];
}

export interface VersionRow {
  id: string;
  file_id: string;
  profile: VersionProfileId;
  status: VersionStatus;
  progress: number;
  size: number;
  estimate: number;
  source_size: number;
  source_mtime_ms: number;
  meta: string | null;
  error: string | null;
  created_at: number;
}

export function createVersionRepo(db: Sqlite) {
  const all = (where = '', ...params: unknown[]) =>
    db
      .prepare<unknown[], VersionRow>(
        `SELECT * FROM versions ${where} ORDER BY created_at, rowid`,
      )
      .all(...params);
  return {
    list: () => all(),
    get: (id: string): VersionRow | undefined => all('WHERE id = ?', id)[0],
    ofFile: (fileId: string) => all('WHERE file_id = ?', fileId),
    next: (): VersionRow | undefined => all("WHERE status = 'queued'")[0],
    /** Legt an oder stellt eine gescheiterte Fassung neu an. */
    add(input: {
      fileId: string;
      profile: VersionProfileId;
      estimate: number;
      sourceSize: number;
      sourceMtimeMs: number;
    }): string {
      const id = newId();
      db.prepare('DELETE FROM versions WHERE file_id = ? AND profile = ?').run(
        input.fileId,
        input.profile,
      );
      db.prepare(
        `INSERT INTO versions (id, file_id, profile, status, estimate, source_size,
         source_mtime_ms, created_at) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)`,
      ).run(
        id,
        input.fileId,
        input.profile,
        input.estimate,
        input.sourceSize,
        input.sourceMtimeMs,
        Date.now(),
      );
      return id;
    },
    start(id: string) {
      db.prepare(
        "UPDATE versions SET status = 'running', progress = 0 WHERE id = ?",
      ).run(id);
    },
    progress(id: string, value: number) {
      db.prepare('UPDATE versions SET progress = ? WHERE id = ?').run(
        value,
        id,
      );
    },
    finish(id: string, size: number, meta: VersionMeta) {
      db.prepare(
        "UPDATE versions SET status = 'done', progress = 1, size = ?, meta = ? WHERE id = ?",
      ).run(size, JSON.stringify(meta), id);
    },
    fail(id: string, error: string) {
      db.prepare(
        "UPDATE versions SET status = 'failed', error = ? WHERE id = ?",
      ).run(error, id);
    },
    /** Nach einem Neustart beginnt Angefangenes von vorn. */
    requeue() {
      db.prepare(
        "UPDATE versions SET status = 'queued', progress = 0 WHERE status = 'running'",
      ).run();
    },
    remove(id: string) {
      db.prepare('DELETE FROM versions WHERE id = ?').run(id);
    },
  };
}
