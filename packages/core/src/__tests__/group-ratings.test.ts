import { describe, expect, it } from 'vitest';
import { groupRatings } from '../ratings.js';

describe('groupRatings', () => {
  it('trennt Kritik und Publikum und schreibt wie die Quelle', () => {
    const { critics, audience } = groupRatings([
      { source: 'Letterboxd', value: 4.2, max: 5 },
      { source: 'Rotten Tomatoes Audience', value: 85, max: 100 },
      { source: 'Metacritic', value: 73, max: 100 },
      { source: 'Rotten Tomatoes', value: 83, max: 100, provider: 'mdblist' },
    ]);
    expect(critics.map((r) => [r.label, r.text])).toEqual([
      ['Rotten Tomatoes', '83 %'],
      ['Metacritic', '73 / 100'],
    ]);
    expect(audience.map((r) => [r.label, r.text])).toEqual([
      ['Rotten Tomatoes', '85 %'],
      ['Letterboxd', '4,2 / 5'],
    ]);
  });
});
