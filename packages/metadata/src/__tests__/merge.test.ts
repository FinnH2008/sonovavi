import { describe, expect, it } from 'vitest';
import { detectLanguage } from '../language.js';
import { mergeDetails } from '../merge.js';
import { scoreHit } from '../score.js';

describe('Spracherkennung', () => {
  it('unterscheidet Deutsch und Englisch und bleibt sonst offen', () => {
    expect(detectLanguage('Ein Hacker erfährt, was die Welt ist.')).toBe('de');
    expect(detectLanguage('A hacker learns what the world is.')).toBe('en');
    expect(detectLanguage('Matrix 1999')).toBeUndefined();
  });
});

describe('Zusammenführen', () => {
  const english = 'The story of a man and his dog.';
  const german = 'Die Geschichte von einem Mann und seinem Hund.';
  const parts = [
    {
      provider: 'wikidata',
      details: { title: 'W', overview: german, criticScore: 70, awards: 'w' },
    },
    {
      provider: 'omdb',
      details: { criticScore: 80, awards: 'o' },
    },
    {
      provider: 'tmdb',
      details: { title: 'T', overview: english, genres: ['Crime', 'Krimi'] },
    },
  ];

  it('nimmt Rang, Sprache und Ausnahmen je Feld', () => {
    const merged = mergeDetails(parts, {}, 'de');
    expect(merged).toMatchObject({
      title: 'T',
      overview: german,
      criticScore: 80,
      awards: 'o',
      genres: ['Krimi'],
    });
    expect(merged.sources).toEqual({
      title: 'tmdb',
      overview: 'wikidata',
      criticScore: 'omdb',
      awards: 'omdb',
      genres: 'tmdb',
    });
    expect(mergeDetails(parts, {}, 'en').overview).toBe(english);
  });

  it('lässt sich die Rangfolge vorgeben', () => {
    const merged = mergeDetails(parts, { title: ['wikidata'] });
    expect(merged.title).toBe('W');
    expect(merged.sources['title']).toBe('wikidata');
  });
});

describe('Bewertung von Treffern', () => {
  const input = { title: 'Der Pate', year: 1972, ids: { tmdb: '238' } };
  const hit = { provider: 'x', id: '1', title: 'Der Pate', year: 1972 };

  it('zählt Titel, Jahr und Kennung', () => {
    expect(scoreHit(input, hit)).toBe(1);
    expect(scoreHit(input, { ...hit, year: 1973 })).toBeCloseTo(0.92);
    expect(scoreHit(input, { ...hit, year: 1990 })).toBeCloseTo(0.65);
    expect(
      scoreHit(input, { ...hit, title: 'x', originalTitle: 'Der Pate' }),
    ).toBe(1);
    expect(
      scoreHit(input, { provider: 'tmdb', id: '238', title: 'anders' }),
    ).toBe(1);
  });
});
