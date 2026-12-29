import { describe, expect, it } from 'vitest';
import {
  buildLightProfile,
  describeLight,
  lookSimilarity,
  parseSubtitles,
  planEvening,
  resampleColors,
  toSrt,
  toVtt,
  type LightFrame,
} from '../index.js';

const frame = (sec: number, over: Partial<LightFrame> = {}): LightFrame => ({
  timeMs: sec * 1000,
  r: 200,
  g: 120,
  b: 60,
  luma: 0.5,
  saturation: 0.5,
  dark: 0.05,
  change: 0.05,
  ...over,
});
const black = { r: 4, g: 4, b: 4, luma: 0.03, saturation: 0, dark: 0.96 };

describe('Lichtspur', () => {
  it('findet Abspann und Szene danach', () => {
    const frames = Array.from({ length: 1200 }, (_, i) => {
      const inCredits = i >= 1000 && i < 1160;
      return frame(i, inCredits ? black : {});
    });
    const light = buildLightProfile(frames, 1_200_000);
    expect(light.creditsStartMs).toBe(1_000_000);
    expect(light.stingerMs).toBe(1_160_000);
    expect(light.warmth).toBeGreaterThan(0.3);
    // Der Abspann zählt nicht zur Helligkeit des Films.
    expect(light.brightness).toBeCloseTo(0.5, 2);
  });
  it('hält eine Nachtszene mitten im Film nicht für den Abspann', () => {
    const frames = Array.from({ length: 6000 }, (_, i) =>
      frame(i, i > 4600 && i < 5000 ? black : {}),
    );
    expect(buildLightProfile(frames, 6_000_000).creditsStartMs).toBeUndefined();
  });
  it('zählt Schnitte, füllt Lücken und beschreibt den Look', () => {
    const frames = Array.from({ length: 60 }, (_, i) =>
      frame(i * 10, { change: 0.5 }),
    );
    const light = buildLightProfile(frames, 600_000);
    expect(light.tempo).toBeCloseTo(6, 0);
    expect(light.colors.length).toBe(720);
    expect([...light.colors.slice(717)]).toEqual([200, 120, 60]);
    expect(describeLight(light)).toEqual(['hell', 'warm', 'ruhig']);
    expect(lookSimilarity(light.vector, light.vector)).toBe(1);
    expect(resampleColors(light.colors, 48).length).toBe(144);
  });
});

describe('Abendprogramm', () => {
  const item = (id: string, minutes: number, extra = {}) => ({
    id,
    kind: 'movie' as const,
    durationMs: minutes * 60_000,
    played: false,
    resumable: false,
    onWatchlist: false,
    ...extra,
  });
  it('schlägt nur vor, was in die Zeit passt', () => {
    const plans = planEvening(
      [item('a', 90), item('b', 150), item('c', 20, { kind: 'short' })],
      { availableMs: 120 * 60_000 },
    );
    expect(plans.every((plan) => plan.totalMs <= 120 * 60_000)).toBe(true);
    expect(plans.some((plan) => plan.itemIds.join() === 'c,a')).toBe(true);
    expect(plans.flatMap((plan) => plan.itemIds)).not.toContain('b');
  });
  it('folgt dem Punkt auf dem Feld', () => {
    const plans = planEvening(
      [
        item('nacht', 100, { brightness: 0.1, tempo: 3 }),
        item('tag', 100, { brightness: 0.5, tempo: 25 }),
      ],
      { availableMs: 120 * 60_000, light: 0, pace: 0 },
    );
    expect(plans[0]?.itemIds).toEqual(['nacht']);
  });
});

describe('Untertitel', () => {
  it('liest SRT, VTT und ASS', () => {
    const srt =
      '1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hallo</i>\r\nWelt\r\n';
    expect(parseSubtitles(srt)).toEqual([
      { startMs: 1000, endMs: 2500, text: 'Hallo\nWelt' },
    ]);
    expect(
      parseSubtitles('WEBVTT\n\n01:47.250 --> 01:50.480\nKlinge')[0]?.startMs,
    ).toBe(107_250);
    const ass =
      '[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Text\n' +
      'Dialogue: 0,0:00:01.50,0:00:03.00,Default,{\\an8}Ja, gut\\Nso';
    expect(parseSubtitles(ass)[0]).toEqual({
      startMs: 1500,
      endMs: 3000,
      text: 'Ja, gut\nso',
    });
  });
  it('schreibt VTT und SRT mit Versatz', () => {
    const cues = [{ startMs: 1000, endMs: 2000, text: 'a < b' }];
    expect(toVtt(cues, 500)).toContain(
      '00:00:01.500 --> 00:00:02.500\na &lt; b',
    );
    expect(parseSubtitles(toSrt(cues))[0]?.startMs).toBe(1000);
  });
});
