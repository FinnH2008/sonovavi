import { describe, expect, it } from 'vitest';
import {
  detectExtra,
  normalizeRating,
  parseEpisodeName,
  parseMovieName,
  parseSubtitleSuffix,
  ratingAge,
  sortTitle,
  titleSimilarity,
} from '../index.js';

describe('Filmnamen', () => {
  it.each([
    ['Sintel (2010)', undefined, 'Sintel', 2010],
    [
      'Tears.of.Steel.2012.1080p.BluRay.x264-GRP',
      undefined,
      'Tears of Steel',
      2012,
    ],
    [
      '2001 A Space Odyssey 1968 2160p',
      undefined,
      '2001 A Space Odyssey',
      1968,
    ],
    [
      'grp-tos.1080p',
      'Tears of Steel (2012) {tmdb-133701}',
      'Tears of Steel',
      2012,
    ],
    ['Web', undefined, 'Web', undefined],
    ['1917 (2019)', undefined, '1917', 2019],
    [
      'Der.Himmel.ueber.Berlin.German.1987.DL.1080p',
      undefined,
      'Der Himmel ueber Berlin',
      1987,
    ],
  ])('%s', (name, folder, title, year) => {
    const parsed = parseMovieName(name, folder);
    expect(parsed.title).toBe(title);
    expect(parsed.year).toBe(year);
  });

  it('liest Kennungen, Fassung und Teil', () => {
    const parsed = parseMovieName(
      "Blade {edition-Director's Cut} {imdb-tt0083658} (1982) 4K",
    );
    expect(parsed.ids).toEqual({ imdb: 'tt0083658' });
    expect(parsed.edition).toBe("Director's Cut");
    expect(parsed.quality).toBe('2160p');
    expect(parseMovieName('Langer Film (1990) CD2').part).toBe(2);
  });
});

describe('Folgennamen', () => {
  it.each([
    [
      'Dark - S01E02 - Lügen',
      ['Dark (2017)', 'Staffel 01'],
      'Dark',
      1,
      2,
      undefined,
      'Lügen',
    ],
    [
      'dark.s02e05e06.1080p.web',
      ['Dark', 'Season 2'],
      'Dark',
      2,
      5,
      6,
      undefined,
    ],
    [
      'Babylon Berlin 1x03',
      ['Babylon Berlin'],
      'Babylon Berlin',
      1,
      3,
      undefined,
      undefined,
    ],
    [
      '04 - Der Plan',
      ['Alte Serie', 'Staffel 3'],
      'Alte Serie',
      3,
      4,
      undefined,
      'Der Plan',
    ],
    [
      '[Grp] Mushishi - 12 [1080p]',
      ['Mushishi'],
      'Mushishi',
      1,
      12,
      undefined,
      undefined,
    ],
    ['The.Expanse.S03E01.720p', [], 'The Expanse', 3, 1, undefined, undefined],
    [
      'Making of S00E01',
      ['Dark', 'Specials'],
      'Dark',
      0,
      1,
      undefined,
      undefined,
    ],
  ])('%s', (name, folders, series, season, episode, end, title) => {
    const parsed = parseEpisodeName(name, folders);
    expect(parsed).toMatchObject({ seriesTitle: series, season, episode });
    expect(parsed?.episodeEnd).toBe(end);
    expect(parsed?.title).toBe(title);
  });

  it('erkennt tägliche Sendungen und lehnt Unlesbares ab', () => {
    expect(parseEpisodeName('Show 2024-03-09', ['Show'])?.airDate).toBe(
      '2024-03-09',
    );
    expect(parseEpisodeName('irgendwas', [])).toBeUndefined();
  });
});

describe('Kleinigkeiten', () => {
  it('ordnet Bonusmaterial ein', () => {
    expect(detectExtra('Sintel-trailer')).toEqual({
      kind: 'trailer',
      title: 'Sintel',
    });
    expect(detectExtra('Am Set', 'Behind The Scenes')?.kind).toBe('behind');
    expect(detectExtra('Sintel (2010)', 'Sintel (2010)')).toBeUndefined();
  });
  it('liest Untertitel-Endungen', () => {
    expect(parseSubtitleSuffix('.de.forced')).toMatchObject({
      language: 'ger',
      isForced: true,
    });
    expect(parseSubtitleSuffix('.en.sdh')).toMatchObject({
      language: 'eng',
      isHearingImpaired: true,
    });
  });
  it('sortiert ohne Artikel', () => {
    expect(sortTitle('Der Pate')).toBe('pate');
    expect(sortTitle('Ocean’s 11') < sortTitle('Ocean’s 112')).toBe(true);
  });
  it('übersetzt Freigaben', () => {
    expect(ratingAge('FSK 16')).toBe(16);
    expect(ratingAge('PG-13')).toBe(12);
    expect(normalizeRating('de-12')).toBe('FSK 12');
    expect(normalizeRating('PG-13')).toBe('PG-13');
  });
  it('vergleicht Titel', () => {
    expect(titleSimilarity('Fast & Furious', 'Fast and Furious')).toBe(1);
    expect(titleSimilarity('Dark', 'Sintel')).toBeLessThan(0.3);
  });
});
