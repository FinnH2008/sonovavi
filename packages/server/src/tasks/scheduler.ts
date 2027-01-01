/** Wiederkehrende Aufgaben: Zeitplan, letzter Lauf und „jetzt ausführen“. */
import {
  ConflictError,
  TASK_IDS,
  type ApiTask,
  type TaskId,
  type TaskRun,
  type TaskSchedule,
} from '@sonovavi/core';
import type { AppContext, TaskService, TaskSettings } from '../context.js';
import { mediaLock } from '../media/lock.js';
import { purge } from '../media/files.js';
import { nextRun, windowOpen, windowStart } from './schedule.js';

const CONFIG = 'tasks.config';
const STATE = 'tasks.state';
const TICK_MS = 30_000;
const DAY_MS = 86_400_000;

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

interface Config extends TaskSettings {
  /** Ein geänderter Plan holt nichts aus der Zeit davor nach. */
  changedAt?: number;
}
interface State {
  /** Seit wann die Aufgabe bekannt ist, solange sie nie lief. */
  since?: number;
  lastRun?: TaskRun;
}
type All<T> = Partial<Record<TaskId, T>>;

const ANALYSIS_OFF = 'Die Analyse ist mit ANALYSIS_ENABLED abgeschaltet.';
const METADATA_OFF = 'Online-Dienste sind mit METADATA_ONLINE abgeschaltet.';

export function createTasks(
  context: () => AppContext,
  now: () => number = Date.now,
): TaskService {
  const created = now();
  const running = new Map<TaskId, Promise<void>>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  /** „Jetzt ausführen“ übergeht das Zeitfenster, bis nichts mehr offen ist. */
  let forced = false;
  let batch: { at: number; done: number; failed: number } | undefined;

  const configs = () => context().store.settings.get<All<Config>>(CONFIG, {});
  const states = () => context().store.settings.get<All<State>>(STATE, {});

  function remember(id: TaskId, change: State): void {
    const all = states();
    context().store.settings.set(STATE, {
      ...all,
      [id]: { ...all[id], ...change },
    });
  }

  function defaults(id: TaskId): TaskSettings {
    const minutes = context().config.SCAN_INTERVAL_MINUTES;
    const daily = (time: string): TaskSchedule => ({
      mode: 'daily',
      time,
      weekday: null,
    });
    switch (id) {
      case 'scan':
        return {
          schedule: minutes ? { mode: 'interval', minutes } : { mode: 'off' },
        };
      case 'analysis':
        return { window: null };
      case 'metadata':
        return { schedule: { mode: 'off' } };
      case 'cleanup':
        return { schedule: daily('04:00'), trashDays: 0 };
      case 'backup':
        return { schedule: daily('03:00'), keep: 7 };
    }
  }

  const settingsOf = (id: TaskId): Config => ({
    ...defaults(id),
    ...configs()[id],
  });

  function unavailable(id: TaskId): string | undefined {
    const { config } = context();
    if (id === 'analysis' && !config.ANALYSIS_ENABLED) return ANALYSIS_OFF;
    if (id === 'metadata' && !config.METADATA_ONLINE) return METADATA_OFF;
    return undefined;
  }

  function plannedAt(id: TaskId): number | null {
    const { schedule, window, changedAt } = settingsOf(id);
    if (unavailable(id)) return null;
    if (id === 'analysis') {
      return window && !windowOpen(window, now())
        ? windowStart(window, now())
        : null;
    }
    if (!schedule) return null;
    const state = states()[id];
    const base = Math.max(
      state?.lastRun?.at ?? state?.since ?? created,
      changedAt ?? 0,
    );
    return nextRun(schedule, base);
  }

  async function cleanup(): Promise<string> {
    const ctx = context();
    const { trashDays = 0 } = settingsOf('cleanup');
    const sessions = ctx.store.users.pruneSessions(
      now() - ctx.config.SESSION_TTL_DAYS * DAY_MS,
    ).changes;
    await ctx.images.prune();
    await ctx.backups.removeStale();
    let removed = 0;
    let failed = 0;
    if (trashDays > 0) {
      await mediaLock(ctx.store, async () => {
        const before = now() - trashDays * DAY_MS;
        for (const entry of ctx.store.media.trashList()) {
          if (entry.deleted_at >= before) continue;
          try {
            await purge(ctx, entry.id);
            removed += 1;
          } catch (error) {
            failed += 1;
            ctx.log.warn({ err: error }, 'Papierkorb: Löschen fehlgeschlagen');
          }
        }
      });
    }
    if (failed) {
      throw new ConflictError(
        `${plural(failed, 'Eintrag', 'Einträge')} im Papierkorb ließ sich nicht löschen.`,
      );
    }
    return [
      `${plural(sessions, 'abgelaufene Anmeldung', 'abgelaufene Anmeldungen')} entfernt`,
      trashDays > 0 &&
        `${plural(removed, 'Eintrag', 'Einträge')} aus dem Papierkorb gelöscht`,
      'Zwischenspeicher aufgeräumt',
    ]
      .filter(Boolean)
      .join(', ');
  }

  const WORK: Record<Exclude<TaskId, 'analysis'>, () => Promise<string>> = {
    async scan() {
      await context().library.scan();
      return 'Alle Bibliotheken eingelesen';
    },
    async metadata() {
      const { library } = context();
      library.refreshAll();
      // Hängt sich an den Lauf, den refreshAll gerade angestoßen hat.
      await library.scan();
      return 'Angaben neu geholt';
    },
    cleanup,
    async backup() {
      const { keep } = settingsOf('backup');
      const made = await context().backups.create('auto', keep);
      return `${made.name} angelegt`;
    },
  };

  async function perform(
    id: Exclude<TaskId, 'analysis'>,
    at: number,
  ): Promise<void> {
    let ok = true;
    let message: string;
    try {
      message = await WORK[id]();
    } catch (error) {
      ok = false;
      message = error instanceof Error ? error.message : String(error);
      context().log.error({ err: error, task: id }, 'Aufgabe fehlgeschlagen');
    }
    // Beim Beenden Abgebrochenes gilt nicht als gelaufen.
    if (stopped) return;
    remember(id, { lastRun: { at, durationMs: now() - at, ok, message } });
  }

  function run(id: TaskId): Promise<void> {
    const reason = unavailable(id);
    if (reason) throw new ConflictError(reason);
    if (stopped) return Promise.resolve();
    if (id === 'analysis') {
      forced = true;
      context().library.wakeAnalysis();
      return Promise.resolve();
    }
    let pending = running.get(id);
    if (!pending) {
      pending = perform(id, now()).finally(() => running.delete(id));
      running.set(id, pending);
    }
    return pending;
  }

  function tick(): void {
    for (const id of TASK_IDS) {
      // Die Analyse läuft von selbst, solange ihr Zeitfenster offen ist.
      if (id === 'analysis' || running.has(id)) continue;
      const at = plannedAt(id);
      if (at !== null && at <= now()) void run(id);
    }
  }

  return {
    analysis: {
      mayRun() {
        const { window } = settingsOf('analysis');
        return forced || !window || windowOpen(window, now());
      },
      before() {
        batch ??= { at: now(), done: 0, failed: 0 };
      },
      after(ok) {
        if (!batch) return;
        batch.done += 1;
        if (!ok) batch.failed += 1;
      },
      idle() {
        if (stopped || (!batch && !forced)) return;
        const { at, done, failed } = batch ?? {
          at: now(),
          done: 0,
          failed: 0,
        };
        batch = undefined;
        forced = false;
        const message = [
          done
            ? `${plural(done, 'Datei', 'Dateien')} analysiert`
            : 'Nichts offen',
          failed && `${String(failed)} fehlgeschlagen`,
        ]
          .filter(Boolean)
          .join(', ');
        remember('analysis', {
          lastRun: { at, durationMs: now() - at, ok: !failed, message },
        });
      },
    },

    start() {
      const known = states();
      for (const id of TASK_IDS) {
        if (!known[id]) remember(id, { since: now() });
      }
      // Beim Start wird ohnehin eingelesen; so steht es auch auf der Seite.
      void run('scan');
      timer = setInterval(tick, TICK_MS);
      timer.unref();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    async idle() {
      await Promise.all(running.values());
    },
    tick,
    run,

    list() {
      const state = states();
      return TASK_IDS.map((id): ApiTask => {
        const { schedule, window, keep, trashDays } = settingsOf(id);
        const reason = unavailable(id);
        return {
          id,
          running:
            id === 'analysis'
              ? forced || context().library.status().analysis.running
              : running.has(id),
          ...(reason && { unavailable: reason }),
          ...(schedule && { schedule }),
          ...(window !== undefined && { window }),
          ...(keep !== undefined && { keep }),
          ...(trashDays !== undefined && { trashDays }),
          lastRun: state[id]?.lastRun ?? null,
          nextRunAt: plannedAt(id),
        };
      });
    },

    configure(id, settings) {
      const all = configs();
      context().store.settings.set(CONFIG, {
        ...all,
        [id]: { ...all[id], ...settings, changedAt: now() },
      });
      if (id === 'analysis') context().library.wakeAnalysis();
    },
  };
}
