import type { ApiPhoto } from '@sonovavi/core/browser';
import { describe, expect, it } from 'vitest';
import { byDay, swipe } from '../lib/photos.js';

const photo = (takenAt: number) => ({ takenAt }) as ApiPhoto;

describe('Fotos', () => {
  it('fasst nach Tagen der Kamerazeit zusammen', () => {
    const groups = byDay([
      photo(Date.UTC(2024, 4, 3, 23, 59)),
      photo(Date.UTC(2024, 4, 3, 0, 0)),
      photo(Date.UTC(2024, 4, 2, 23, 59)),
    ]);
    expect(groups.map((g) => [g.start, g.photos.length])).toEqual([
      [0, 2],
      [2, 1],
    ]);
    expect(groups[0]?.day).toBe('Freitag, 3. Mai 2024');
  });

  it('deutet Wischbewegungen', () => {
    expect(swipe(-80, 10)).toBe('next');
    expect(swipe(80, -10)).toBe('previous');
    expect(swipe(5, 120)).toBe('close');
    expect(swipe(10, 10)).toBeUndefined();
  });
});
