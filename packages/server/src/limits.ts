/**
 * Zeitgrenzen je Konto: erlaubtes Fenster und Minuten am Tag, beides in der
 * Zeit des Servers. Gezählt wird, was der Server selbst sieht: Abrufe von
 * Videodaten und Fortschrittsmeldungen.
 */
import { ForbiddenError } from '@sonovavi/core';
import type { Store, UserRow } from '@sonovavi/db';

/** So viel zählt ein Lebenszeichen höchstens. */
const STEP_MS = 90_000;
/** Nach längerer Stille beginnt die Zählung neu. */
const IDLE_MS = 10 * 60_000;

export interface Limits {
  /** Warum dieses Konto gerade nicht schauen darf. */
  refusal(user: UserRow): string | undefined;
  /** Wirft, wenn gerade nicht geschaut werden darf. */
  check(user: UserRow): void;
  /** Zählt die Zeit seit dem letzten Lebenszeichen. */
  count(user: UserRow): void;
  /** Zählen und prüfen, für jeden Abruf von Videodaten. */
  watch(user: UserRow): void;
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function createLimits(store: Store): Limits {
  const last = new Map<string, number>();
  const today = () => new Date().toLocaleDateString('sv');

  const limits: Limits = {
    refusal(user) {
      if (user.is_admin) return undefined;
      const { window_from: from, window_to: to, daily_minutes: max } = user;
      if (from !== null && to !== null) {
        const now = new Date();
        const minute = now.getHours() * 60 + now.getMinutes();
        // Über Mitternacht, etwa 20:00 bis 02:00.
        const open =
          from < to
            ? minute >= from && minute < to
            : minute >= from || minute < to;
        if (!open) {
          return `Gerade ist keine Fernsehzeit. Schauen geht von ${clock(from)} bis ${clock(to)} Uhr.`;
        }
      }
      if (
        max !== null &&
        store.users.watchedMs(user.id, today()) >= max * 60_000
      ) {
        return 'Für heute ist die Zeit aufgebraucht. Morgen geht es weiter.';
      }
      return undefined;
    },
    check(user) {
      const reason = limits.refusal(user);
      if (reason) throw new ForbiddenError(reason);
    },
    count(user) {
      if (user.is_admin || user.daily_minutes === null) return;
      const now = Date.now();
      const gap = now - (last.get(user.id) ?? -Infinity);
      last.set(user.id, now);
      // Mehrere Geräte zugleich zählen die Uhrzeit nur einmal.
      if (gap > 0 && gap <= IDLE_MS) {
        store.users.addWatchedMs(user.id, today(), Math.min(gap, STEP_MS));
      }
    },
    watch(user) {
      limits.check(user);
      limits.count(user);
      limits.check(user);
    },
  };
  return limits;
}
