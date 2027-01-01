import { describe, expect, it } from 'vitest';
import {
  isFiltered,
  itemsFromRules,
  paramsFromRules,
  rulesFromParams,
} from '../lib/filter.js';

const rules = {
  status: 'inprogress',
  favorite: true,
  genres: ['a', 'b'],
  decade: 1990,
  studios: ['c'],
  person: 'p',
  resolution: 'fhd',
  hdr: true,
  audio: 'ger',
  library: 'l',
} as const;

describe('Filter in der Adresse', () => {
  it('übersteht Hin und Zurück und lässt die Sortierung stehen', () => {
    const params = paramsFromRules(
      { ...rules, genres: ['a', 'b'], studios: ['c'] },
      new URLSearchParams('sortierung=neu&status=gesehen'),
    );
    expect(params.get('sortierung')).toBe('neu');
    expect(params.get('status')).toBe('angefangen');
    expect(rulesFromParams(params)).toEqual(rules);
    expect(itemsFromRules(rulesFromParams(params)).genre).toBe('a,b');
  });

  it('übergeht Unsinn und zählt die Bibliothek nicht als Filter', () => {
    const found = rulesFromParams(
      new URLSearchParams('status=x&aufloesung=8k&jahrzehnt=ab&library=l'),
    );
    expect(found).toEqual({ library: 'l' });
    expect(isFiltered(found)).toBe(false);
  });
});
