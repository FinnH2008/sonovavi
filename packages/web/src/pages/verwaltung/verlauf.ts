/** Zeitraum und Balken für den Verlauf, ohne Anzeige, damit testbar. */
import type { HistoryStats } from '@sonovavi/core/browser';

/** Ortsdatum als JJJJ-MM-TT, wie es das Datumsfeld will. */
export const dayInput = (value: Date): string => value.toLocaleDateString('sv');

const at = (day: string) => new Date(`${day}T00:00`);

/** „Bis“ zählt den ganzen Tag mit. */
export function rangeOf(from: string, to: string) {
  const end = to ? at(to) : undefined;
  end?.setDate(end.getDate() + 1);
  return {
    ...(from && { from: Math.max(0, at(from).getTime()) }),
    ...(end && { to: Math.max(0, end.getTime() - 1) }),
  };
}

const MAX_DAYS = 62;
const MAX_BARS = 104;

/** Füllt Lücken; lange Zeiträume werden zu Wochen ab Montag. */
export function chartBars(
  days: HistoryStats['days'],
  from: string,
  to: string,
  today = new Date(),
) {
  const start = at(from || (days[0]?.day ?? dayInput(today)));
  const end = at(to || dayInput(today));
  const weekly = (end.getTime() - start.getTime()) / 86_400_000 >= MAX_DAYS;
  const monday = (date: Date) => {
    const result = new Date(date);
    result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
    return result;
  };
  const slot = (date: Date) => dayInput(weekly ? monday(date) : date);
  const sums = new Map<string, { plays: number; watchedMs: number }>();
  for (const cursor = new Date(start); cursor <= end;) {
    sums.set(slot(cursor), { plays: 0, watchedMs: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  for (const day of days) {
    const sum = sums.get(slot(at(day.day)));
    if (!sum) continue;
    sum.plays += day.plays;
    sum.watchedMs += day.watchedMs;
  }
  const bars = [...sums].map(([day, sum]) => ({ day, ...sum }));
  return { weekly, bars: bars.slice(-MAX_BARS) };
}
