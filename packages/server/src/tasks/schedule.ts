/** Rechnen mit Zeitplänen, in der Zeitzone des Servers. */
import type { TaskSchedule, TimeWindow } from '@sonovavi/core';

const minutesOf = (time: string): number => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Erstes Mal `time` nach `after`, auf Wunsch nur an einem Wochentag. */
function nextDaily(
  time: string,
  weekday: number | null,
  after: number,
): number {
  const minutes = minutesOf(time);
  const date = new Date(after);
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  while (
    date.getTime() <= after ||
    (weekday !== null && date.getDay() !== weekday)
  ) {
    date.setDate(date.getDate() + 1);
    // Nach einer Zeitumstellung gilt wieder die gewünschte Uhrzeit.
    date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  }
  return date.getTime();
}

export function nextRun(schedule: TaskSchedule, after: number): number | null {
  switch (schedule.mode) {
    case 'off':
      return null;
    case 'interval':
      return after + schedule.minutes * 60_000;
    case 'daily':
      return nextDaily(schedule.time, schedule.weekday, after);
  }
}

export function windowOpen(window: TimeWindow, at: number): boolean {
  const date = new Date(at);
  const now = date.getHours() * 60 + date.getMinutes();
  const from = minutesOf(window.from);
  const to = minutesOf(window.to);
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

export const windowStart = (window: TimeWindow, after: number): number =>
  nextDaily(window.from, null, after);
