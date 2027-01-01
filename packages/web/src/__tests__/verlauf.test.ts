import { describe, expect, it } from 'vitest';
import { chartBars, rangeOf } from '../pages/verwaltung/verlauf.js';

describe('Verlauf', () => {
  it('zählt den Endtag mit', () => {
    const range = rangeOf('2027-01-01', '2027-01-01');
    expect((range.to ?? 0) - (range.from ?? 0)).toBe(86_400_000 - 1);
    expect(rangeOf('', '')).toEqual({});
  });

  it('füllt Lücken je Tag und fasst lange Zeiträume zu Wochen', () => {
    const days = [{ day: '2027-01-03', plays: 2, watchedMs: 10 }];
    const short = chartBars(days, '2027-01-01', '2027-01-05');
    expect(short.weekly).toBe(false);
    expect(short.bars.map((bar) => bar.plays)).toEqual([0, 0, 2, 0, 0]);
    const long = chartBars(days, '2026-10-01', '2027-01-05');
    expect(long.weekly).toBe(true);
    expect(long.bars.at(-2)).toMatchObject({ day: '2026-12-28', plays: 2 });
  });
});
