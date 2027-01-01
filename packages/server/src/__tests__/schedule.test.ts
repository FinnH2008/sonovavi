import { describe, expect, it } from 'vitest';
import { nextRun, windowOpen } from '../tasks/schedule.js';

const at = (day: number, hours: number, minutes = 0) =>
  new Date(2027, 0, day, hours, minutes).getTime();

describe('Zeitpläne', () => {
  it('rechnet Abstand und Uhrzeit', () => {
    expect(nextRun({ mode: 'off' }, at(1, 0))).toBeNull();
    expect(nextRun({ mode: 'interval', minutes: 90 }, at(1, 0))).toBe(
      at(1, 1, 30),
    );
    const daily = { mode: 'daily', time: '03:00', weekday: null } as const;
    expect(nextRun(daily, at(1, 2))).toBe(at(1, 3));
    expect(nextRun(daily, at(1, 3))).toBe(at(2, 3));
    // Der 1. Januar 2027 ist ein Freitag.
    expect(nextRun({ ...daily, weekday: 1 }, at(1, 2))).toBe(at(4, 3));
  });

  it('kennt Fenster über Mitternacht', () => {
    const night = { from: '23:00', to: '06:00' };
    expect(windowOpen(night, at(1, 23))).toBe(true);
    expect(windowOpen(night, at(1, 5, 59))).toBe(true);
    expect(windowOpen(night, at(1, 6))).toBe(false);
    expect(windowOpen({ from: '01:00', to: '02:00' }, at(1, 0, 30))).toBe(
      false,
    );
  });
});
