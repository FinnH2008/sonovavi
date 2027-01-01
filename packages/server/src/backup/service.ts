/** Sicherungen im Datenordner: anlegen, hochladen, vormerken, zurückspielen. */
import fs from 'node:fs/promises';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyBaseLogger } from 'fastify';
import {
  AppError,
  newId,
  NotFoundError,
  ValidationError,
  type ApiBackup,
  type BackupKind,
} from '@sonovavi/core';
import { inspectBackup, replaceDatabase, type Store } from '@sonovavi/db';
import type { BackupService } from '../context.js';
import { mediaLock } from '../media/lock.js';

/** Obergrenze für hochgeladene Dateien. */
const UPLOAD_LIMIT = 2 * 1024 ** 3;
/** So viele Stände von vor einem Zurückspielen bleiben liegen. */
const KEEP_SAFETY = 3;
const STALE_MS = 86_400_000;

const PREFIX: Record<BackupKind, string> = {
  auto: 'auto',
  manual: 'manual',
  upload: 'upload',
  safety: 'vor-restore',
};
/** Nur selbst vergebene Namen; Pfadzeichen kommen darin nicht vor. */
const NAME =
  /^sonovavi-(auto|manual|upload|vor-restore)-\d{8}-\d{6}(-\d{1,3})?\.db$/;

const kindOf = (name: string): BackupKind | undefined => {
  const prefix = NAME.exec(name)?.[1];
  return (Object.keys(PREFIX) as BackupKind[]).find(
    (kind) => PREFIX[kind] === prefix,
  );
};

const folderOf = (database: string) =>
  path.join(path.dirname(database), 'backups');
const pendingOf = (database: string) => `${database}.restore`;
const noteOf = (database: string) => `${database}.restore.json`;

function freeName(folder: string, kind: BackupKind): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  const stamp = `${String(now.getFullYear())}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const base = `sonovavi-${PREFIX[kind]}-${stamp}`;
  let name = `${base}.db`;
  for (let i = 2; existsSync(path.join(folder, name)); i += 1) {
    name = `${base}-${String(i)}.db`;
  }
  return name;
}

/** Zeitstempel im Namen sortieren die Stände, der neueste zuletzt. */
const byAge = (a: string, b: string) =>
  a
    .replace(/\.db$/, '')
    .localeCompare(b.replace(/\.db$/, ''), 'en', { numeric: true });

function surplus(names: string[], kind: BackupKind, keep: number): string[] {
  const own = names.filter((name) => kindOf(name) === kind).sort(byAge);
  return own.slice(0, Math.max(0, own.length - keep));
}

/**
 * Spielt eine vorgemerkte Sicherung ein. Muss vor dem Öffnen der Datenbank
 * laufen. Schlägt die Prüfung fehl, bleibt der jetzige Stand.
 */
export function applyPendingRestore(
  database: string,
  log: FastifyBaseLogger,
): void {
  const pending = pendingOf(database);
  if (!existsSync(pending)) return;
  const folder = folderOf(database);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    replaceDatabase(
      database,
      pending,
      path.join(folder, freeName(folder, 'safety')),
    );
    for (const name of surplus(readdirSync(folder), 'safety', KEEP_SAFETY)) {
      rmSync(path.join(folder, name), { force: true });
    }
    log.warn('Die vorgemerkte Sicherung wurde eingespielt.');
  } catch (error) {
    log.error(
      { err: error },
      'Die vorgemerkte Sicherung ließ sich nicht einspielen. Der bisherige Stand bleibt.',
    );
    renameSync(pending, `${pending}-fehlgeschlagen`);
  }
  rmSync(noteOf(database), { force: true });
}

export function createBackups(deps: {
  store: Store;
  database: string;
  /** `reason` ist ein Fehlerkürzel wie ENOSPC, nie eine Meldung mit Pfaden. */
  onFailure?: (kind: BackupKind, reason?: string) => void;
}): BackupService {
  const { store, database, onFailure } = deps;
  const folder = folderOf(database);
  const pending = pendingOf(database);
  const note = noteOf(database);
  // Nacheinander, sonst räumt einer weg, was der andere gerade liest.
  const owner = {};
  const locked = <T>(run: () => Promise<T>) => mediaLock(owner, run);
  const ready = () => fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = () => path.join(folder, `.${newId()}.tmp`);

  async function describe(name: string): Promise<ApiBackup | undefined> {
    const kind = kindOf(name);
    if (!kind) return undefined;
    // lstat: Ein untergeschobener Verweis wird nicht verfolgt.
    const stat = await fs.lstat(path.join(folder, name)).catch(() => undefined);
    if (!stat?.isFile()) return undefined;
    return { name, kind, size: stat.size, createdAt: Math.round(stat.mtimeMs) };
  }

  /** Pfad zu einer vorhandenen Sicherung; alles andere gibt es nicht. */
  async function file(name: string): Promise<{ path: string; size: number }> {
    const found = await describe(name);
    if (!found) throw new NotFoundError('Diese Sicherung gibt es nicht.');
    return { path: path.join(folder, found.name), size: found.size };
  }

  /** Legt `source` unter einem freien Namen ab. */
  async function keepAs(source: string, kind: BackupKind): Promise<ApiBackup> {
    await fs.chmod(source, 0o600);
    const name = freeName(folder, kind);
    await fs.rename(source, path.join(folder, name));
    const found = await describe(name);
    if (!found) throw new NotFoundError('Diese Sicherung gibt es nicht.');
    return found;
  }

  async function cancel(): Promise<void> {
    // Erst die Datei: Bricht es dazwischen ab, wird nichts mehr eingespielt.
    await fs.rm(pending, { force: true });
    await fs.rm(note, { force: true });
  }

  const service: BackupService = {
    uploadLimit: UPLOAD_LIMIT,
    file,

    async list() {
      const names = await fs.readdir(folder).catch(() => []);
      const found = await Promise.all(names.map(describe));
      return found
        .flatMap((entry) => entry ?? [])
        .sort((a, b) => b.createdAt - a.createdAt || byAge(b.name, a.name));
    },

    create(kind, keep) {
      return locked(async () => {
        await ready();
        const target = temporary();
        try {
          await store.backup(target);
          const made = await keepAs(target, kind);
          if (keep !== undefined) {
            const names = await fs.readdir(folder);
            for (const name of surplus(names, kind, keep)) {
              await fs.rm(path.join(folder, name), { force: true });
            }
          }
          return made;
        } finally {
          await fs.rm(target, { force: true });
        }
      }).catch((error: unknown) => {
        const { code } = error as { code?: unknown };
        onFailure?.(
          kind,
          typeof code === 'string' && /^[A-Z_]+$/.test(code) ? code : undefined,
        );
        throw error;
      });
    },

    remove(name) {
      return locked(async () => fs.rm((await file(name)).path));
    },

    async upload(body, length) {
      const tooLarge = () =>
        new AppError('too_large', 'Die Datei ist zu groß.', 413);
      const limit = service.uploadLimit;
      if ((length ?? 0) > limit) throw tooLarge();
      await ready();
      const target = temporary();
      let received = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          if (received > limit) done(tooLarge());
          else done(null, chunk);
        },
      });
      try {
        const handle = await fs.open(target, 'wx', 0o600);
        await pipeline(body, counter, handle.createWriteStream());
        if (length !== undefined && received !== length) {
          throw new ValidationError('Die Datei kam unvollständig an.');
        }
        return await locked(async () => {
          inspectBackup(target);
          return keepAs(target, 'upload');
        });
      } finally {
        await fs.rm(target, { force: true });
      }
    },

    stage(name) {
      return locked(async () => {
        const source = (await file(name)).path;
        const target = temporary();
        try {
          await fs.copyFile(source, target);
          await fs.chmod(target, 0o600);
          inspectBackup(target);
          await cancel();
          // Erst der Vermerk: Ohne die Datei daneben gilt nichts als vorgemerkt.
          await fs.writeFile(
            note,
            JSON.stringify({ name, requestedAt: Date.now() }),
            { mode: 0o600 },
          );
          await fs.rename(target, pending);
        } finally {
          await fs.rm(target, { force: true });
        }
      });
    },

    cancel: () => locked(cancel),

    async pending() {
      if (!existsSync(pending)) return null;
      const text = await fs.readFile(note, 'utf8').catch(() => undefined);
      return text
        ? (JSON.parse(text) as { name: string; requestedAt: number })
        : null;
    },

    async removeStale() {
      const names = await fs.readdir(folder).catch(() => []);
      for (const name of names.filter((entry) => entry.endsWith('.tmp'))) {
        const target = path.join(folder, name);
        const stat = await fs.stat(target).catch(() => undefined);
        if (stat && Date.now() - stat.mtimeMs > STALE_MS) {
          await fs.rm(target, { force: true });
        }
      }
    },
  };
  return service;
}
