import { describe, expect, it } from 'vitest';
import { autoplayCounter } from '../lib/stillWatching.js';
import {
  delayLabel,
  MAX_DELAY_MS,
  readDelay,
  writeDelay,
} from '../lib/subtitleDelay.js';
import { activeText, nativeCues } from '../player/cues.js';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('Versatz der Untertitel', () => {
  it('wird je Spur gemerkt, begrenzt und bei null vergessen', () => {
    const store = memory();
    expect(readDelay(store, 'a')).toBe(0);
    writeDelay(store, 'a', -700);
    writeDelay(store, 'b', 9e9);
    expect(readDelay(store, 'a')).toBe(-700);
    expect(readDelay(store, 'b')).toBe(MAX_DELAY_MS);
    writeDelay(store, 'a', 0);
    expect(store.getItem('sonovavi.versatz')).toBe(`{"b":${MAX_DELAY_MS}}`);
  });

  it('übersteht kaputten und vollen Speicher', () => {
    const broken = {
      getItem: () => '{kaputt',
      setItem: () => {
        throw new Error('voll');
      },
    };
    expect(readDelay(broken, 'a')).toBe(0);
    expect(() => {
      writeDelay(broken, 'a', 100);
    }).not.toThrow();
  });

  it('steht mit Vorzeichen da', () => {
    expect([-1200, 0, 500].map(delayLabel)).toEqual([
      '−1,2 s',
      '0 s',
      '+0,5 s',
    ]);
  });

  it('verschiebt die Zeilen auch für die Textspur des Browsers', () => {
    const cues = [
      { startMs: 0, endMs: 500, text: 'weg' },
      { startMs: 1000, endMs: 2000, text: 'A < B' },
    ];
    expect(nativeCues(cues, -800)).toEqual([
      { start: 0.2, end: 1.2, text: 'A &lt; B' },
    ]);
    // So rechnet der Player: Abspielzeit minus Versatz.
    expect(activeText(cues, 1500 - 800)).toBe('');
    expect(activeText(cues, 1900 - 800)).toBe('A < B');
  });
});

describe('Schaust du noch?', () => {
  it('fragt nach drei Starten ohne Eingabe und zählt danach neu', () => {
    const counter = autoplayCounter();
    const three = () => [1, 2, 3].map(() => counter.advance());
    expect(three()).toEqual([true, true, true]);
    expect(counter.advance()).toBe(false);
    expect(counter.advance()).toBe(false);
    counter.input();
    expect(three()).toEqual([true, true, true]);
    expect(counter.advance()).toBe(false);
  });
});
