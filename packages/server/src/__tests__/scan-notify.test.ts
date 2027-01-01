import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, video } from './scan-helpers.js';

describe('Neue Titel beim Einlesen', () => {
  it('meldet beim ersten Lauf nichts als neue Folge, Umbenanntes nie', async () => {
    const calls: { ids: string[]; known: string[] }[] = [];
    const h = await harness({
      notify: {
        added: (ids, known) => calls.push({ ids, known }),
        finished: () => undefined,
      },
    });
    const root = path.join(h.media, 'serien');
    const season = path.join(root, 'Hafenkante', 'Staffel 1');
    await fs.mkdir(season, { recursive: true });
    await video(path.join(season, 'Hafenkante S01E01.mp4'));
    const { id } = h.store.libraries.create({
      name: 'Serien',
      kind: 'shows',
      paths: [root],
    });
    await h.library.scan(id);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.ids).toHaveLength(1);
    expect(calls[0]?.known).toEqual([]);

    await fs.rename(
      path.join(season, 'Hafenkante S01E01.mp4'),
      path.join(season, 'Hafenkante - S01E01 - Anfang.mp4'),
    );
    await video(path.join(season, 'Hafenkante S01E02.mp4'), { seed: 2 });
    await h.library.scan(id);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.known).toHaveLength(1);
    expect(h.store.items.get(calls[1]?.known[0] ?? '')?.number).toBe(2);
    await h.close();
  });
});
