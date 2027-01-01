import type { PlayTicket } from '@sonovavi/core/browser';
import { describe, expect, it } from 'vitest';
import { castPlan, castSupport, reachable } from '../lib/cast.js';

describe('Chromecast', () => {
  it('braucht HTTPS und Chrome', () => {
    expect(castSupport({ isSecureContext: false, chrome: {} })).toBe('https');
    expect(castSupport({ isSecureContext: true })).toBe('browser');
    expect(castSupport({ isSecureContext: true, chrome: {} })).toBe('ready');
    expect(reachable('localhost')).toBe(false);
    expect(reachable('kino.example.org')).toBe(true);
  });

  it('beschreibt Untertitel und Stelle für den Empfänger', () => {
    const ticket = {
      url: '/api/cast/t/hls/index.m3u8',
      isHls: true,
      mime: 'application/vnd.apple.mpegurl',
      startMs: 12_000,
      subtitleIndex: 2,
      item: { title: 'Nachtzug' },
      file: {
        subtitles: [
          {
            index: 2,
            label: 'Deutsch',
            isText: true,
            url: '/api/cast/t/s.vtt',
          },
          { index: 3, label: 'Bilder', isText: false },
        ],
      },
    } as unknown as PlayTicket;
    const plan = castPlan(ticket, 'https://kino.example.org');
    expect(plan.url).toBe('https://kino.example.org/api/cast/t/hls/index.m3u8');
    expect(plan.currentTime).toBe(12);
    expect(plan.tracks.map((track) => track.id)).toEqual([3]);
    expect(plan.activeTrackIds).toEqual([3]);
  });
});
