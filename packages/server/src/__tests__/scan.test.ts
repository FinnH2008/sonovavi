import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LookupResult } from '@sonovavi/metadata';
import {
  fakeSource,
  harness,
  srt,
  video,
  type Harness,
} from './scan-helpers.js';

const titles = (h: Harness, type: 'movie' | 'series' | 'video' | 'extra') =>
  h
    .all([type])
    .map((item) => item.title)
    .sort();

describe('Filme einlesen', () => {
  let h: Harness;
  let root: string;
  let libraryId: string;
  const film = () => path.join(root, 'Sintel (2010)');

  beforeAll(async () => {
    h = await harness();
    root = path.join(h.media, 'filme');
    await video(path.join(film(), 'Sintel (2010) - 720p.mp4'), { seed: 1 });
    await video(path.join(film(), 'Sintel (2010) - 1080p.mp4'), {
      seed: 2,
      size: '128x72',
    });
    await video(path.join(film(), 'Sintel (2010)-trailer.mp4'), { seed: 3 });
    await video(path.join(film(), 'Behind the Scenes', 'Making.mp4'), {
      seed: 4,
    });
    await video(path.join(film(), 'sample.mp4'), { seed: 5 });
    await srt(path.join(film(), 'Sintel (2010) - 1080p.de.srt'), ['Hallo']);
    await srt(
      path.join(film(), 'Subs', 'Sintel (2010) - 1080p.en.forced.srt'),
      ['Hello'],
    );
    await video(path.join(root, 'Tears.of.Steel.2012.1080p.WEB.x264.mp4'), {
      seed: 6,
    });
    await video(path.join(root, '.versteckt', 'Geheim.mp4'), { seed: 7 });
    await video(path.join(root, '@eaDir', 'Vorschau.mp4'), { seed: 8 });
    await video(path.join(root, 'Privat', 'Nicht.mp4'), { seed: 9 });
    await fs.writeFile(path.join(root, 'Privat', '.nomedia'), '');
    await video(path.join(h.base, 'draussen', 'Fremd.mp4'), { seed: 10 });
    await fs.symlink(path.join(h.base, 'draussen'), path.join(root, 'link'));
    libraryId = h.store.libraries.create({
      name: 'Filme',
      kind: 'movies',
      paths: [root],
    }).id;
    await h.library.scan(libraryId);
  });
  afterAll(() => h.close());

  it('findet Filme und lässt Verstecktes, Proben und Fremdes aus', () => {
    expect(titles(h, 'movie')).toEqual(['Sintel', 'Tears of Steel']);
    expect(titles(h, 'extra')).toEqual(['Making', 'Sintel (2010)']);
  });

  it('fasst Fassungen zusammen, die beste zuerst', () => {
    const sintel = h.all(['movie']).find((item) => item.title === 'Sintel');
    const files = h.store.files.ofItem(sintel?.id ?? '');
    expect(files.map((file) => file.height)).toEqual([72, 36]);
    expect(files.map((file) => file.position)).toEqual([0, 1]);
    expect(sintel?.year).toBe(2010);
    expect(sintel?.runtime_ms).toBeGreaterThan(1500);
    const external = files[0]?.streams.filter((s) => s.externalPath);
    expect(external).toMatchObject([
      { index: 1000, language: 'ger', isForced: false },
      { index: 1001, language: 'eng', isForced: true, codec: 'subrip' },
    ]);
    const extras = h.all(['extra']);
    expect(extras.every((extra) => extra.parent_id === sintel?.id)).toBe(true);
  });

  it('zeichnet Plakat und Szenenbild, wenn kein Dienst eines hat', () => {
    const sintel = h.all(['movie']).find((item) => item.title === 'Sintel');
    const images = h.store.items.images(sintel?.id ?? '');
    expect(images.map((image) => [image.kind, image.source])).toEqual([
      ['backdrop', 'film'],
      ['poster', 'film'],
    ]);
    expect(sintel && JSON.parse(sintel.colors ?? '[]')).toHaveLength(3);
  });

  it('erkennt neue Untertitel neben unveränderten Videos', async () => {
    await srt(path.join(film(), 'Sintel (2010) - 720p.fr.srt'), ['Salut']);
    await h.library.scan(libraryId);
    const languages = h
      .all(['movie'])
      .flatMap((item) => h.store.files.ofItem(item.id))
      .flatMap((file) => file.streams)
      .filter((stream) => stream.externalPath)
      .map((stream) => stream.language);
    expect(languages).toContain('fre');
  });

  it('behält beim Umbenennen Kennung und Sehstand', async () => {
    const before = h
      .all(['movie'])
      .find((item) => item.title === 'Tears of Steel');
    const file = h.store.files.ofItem(before?.id ?? '')[0];
    await fs.rename(
      path.join(root, 'Tears.of.Steel.2012.1080p.WEB.x264.mp4'),
      path.join(root, 'Tears of Steel (2012).mp4'),
    );
    await h.library.scan(libraryId);
    const after = h
      .all(['movie'])
      .find((item) => item.title === 'Tears of Steel');
    expect(after?.id).toBe(before?.id);
    expect(h.store.files.ofItem(after?.id ?? '')[0]?.id).toBe(file?.id);
  });

  it('markiert bei abgezogener Wurzel nichts als fehlend', async () => {
    await fs.rename(root, `${root}-weg`);
    await h.library.scan(libraryId);
    await fs.mkdir(root);
    await h.library.scan(libraryId);
    const missing = h.store.files
      .listOfLibrary(libraryId)
      .filter((file) => file.missing_since !== null);
    expect(missing).toEqual([]);
    expect(titles(h, 'movie')).toHaveLength(2);
    await fs.rmdir(root);
    await fs.rename(`${root}-weg`, root);
  });

  it('entfernt Gelöschtes erst nach sieben Tagen', async () => {
    await fs.rm(path.join(root, 'Tears of Steel (2012).mp4'));
    await h.library.scan(libraryId);
    expect(titles(h, 'movie')).toHaveLength(2);
    expect(
      h.store.files.listOfLibrary(libraryId).filter((f) => f.missing_since),
    ).toHaveLength(1);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 8 * 86_400_000);
    await h.library.scan(libraryId);
    clock.mockRestore();
    expect(titles(h, 'movie')).toEqual(['Sintel']);
    const last = h.events.filter((event) => event.type === 'library').at(-1);
    expect(
      h.events.some((e) => e.type === 'library' && e.removedIds.length),
    ).toBe(true);
    expect(last).toBeDefined();
  });
});

const found = (details: Partial<LookupResult['details']>): LookupResult => ({
  state: 'matched',
  confidence: 0.95,
  details: { sources: { title: 'tmdb', overview: 'tmdb' }, ...details },
  problems: [],
});

describe('Serien, Videos und Angaben der Dienste', () => {
  let h: Harness;
  let shows: string;
  const lookups: string[] = [];
  const metadata = fakeSource({
    async lookup(input) {
      lookups.push(input.title);
      if (input.kind === 'series') {
        return found({
          title: 'Die Serie',
          overview: 'Worum es geht.',
          ids: { tmdb: '7' },
          genres: ['Drama'],
          networks: ['ARD'],
          ratingLabel: '12',
          seasons: [{ season: 1, title: 'Erste Staffel' }],
          episodes: [1, 2, 3, 5].map((episode) => ({
            season: 1,
            episode,
            title: `Titel ${episode}`,
            overview: `Inhalt ${episode}`,
          })),
        });
      }
      return found({
        title: `${input.title} (erkannt)`,
        overview: 'Ein Film.',
        collection: { id: '99', name: 'Die Reihe' },
        credits: Array.from({ length: 60 }, (_, i) => ({
          name: `Person ${i}`,
          kind: 'actor' as const,
        })),
        ratings: [{ source: 'tmdb', value: 7.5, max: 10 }],
      });
    },
    async search() {
      return [
        {
          provider: 'tmdb',
          id: '5',
          title: 'Anderer',
          confidence: 0.4,
          posterUrl: 'https://bild.test/p.jpg',
        },
      ];
    },
    async fetchById(_kind, provider, id) {
      return found({ title: `Gewählt ${id}`, ids: { [provider]: id } });
    },
  });

  beforeAll(async () => {
    h = await harness({ metadata });
    shows = path.join(h.media, 'serien');
    const season = path.join(shows, 'Die Serie (2020)', 'Staffel 1');
    await video(path.join(season, 'Die Serie S01E01.mp4'), { seed: 1 });
    await video(path.join(season, 'Die Serie S01E01 2160p.mp4'), { seed: 2 });
    await video(path.join(season, 'Die Serie S01E02-E03.mp4'), { seed: 3 });
    await video(
      path.join(shows, 'Die Serie (2020)', 'Extras', 'Interview.mp4'),
      { seed: 4 },
    );
    h.store.libraries.create({
      name: 'Serien',
      kind: 'shows',
      paths: [shows],
    });
    const videos = path.join(h.media, 'videos');
    await video(path.join(videos, 'Urlaub', '2019-07-04 Am Meer.mp4'), {
      seed: 5,
    });
    await video(path.join(videos, 'VID_20190704_1234.mp4'), {
      seed: 6,
      extra: ['-metadata', 'title=Geburtstag'],
    });
    h.store.libraries.create({
      name: 'Videos',
      kind: 'videos',
      paths: [videos],
    });
    const films = path.join(h.media, 'filme');
    await video(path.join(films, 'Alpha (2001)', 'Alpha (2001).mp4'), {
      seed: 7,
    });
    h.store.libraries.create({
      name: 'Filme',
      kind: 'movies',
      paths: [films],
    });
    await h.library.scan();
  });
  afterAll(() => h.close());

  it('baut Serie, Staffel und Folgen mit Doppelfolge und Fassungen', () => {
    const [series] = h.all(['series']);
    expect(series).toMatchObject({
      title: 'Die Serie',
      match_state: 'matched',
      rating_label: 'FSK 12',
      rating_age: 12,
    });
    expect(h.all(['season']).map((s) => s.title)).toEqual(['Erste Staffel']);
    const episodes = h
      .all(['episode'])
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    expect(episodes.map((e) => [e.number, e.number_end, e.title])).toEqual([
      [1, null, 'Titel 1'],
      [2, 3, 'Titel 2'],
    ]);
    expect(h.store.files.ofItem(episodes[0]?.id ?? '')).toHaveLength(2);
    expect(h.all(['extra'])[0]).toMatchObject({
      parent_id: series?.id,
      extra_kind: 'other',
    });
    expect(h.store.items.tagsOf(series?.id ?? '').map((t) => t.name)).toContain(
      'ARD',
    );
    expect(h.store.items.image(episodes[0]?.id ?? '', 'thumb')?.source).toBe(
      'film',
    );
  });

  it('liest Videos ohne Online-Suche und nutzt Tags nur bei Kameranamen', () => {
    expect(titles(h, 'video')).toEqual(['2019-07-04 Am Meer', 'Geburtstag']);
    expect(h.all(['video']).every((v) => v.match_state === 'none')).toBe(true);
    expect(lookups).not.toContain('Geburtstag');
    expect(
      h.all(['video']).find((v) => v.title.startsWith('2019'))?.premiere_date,
    ).toBe('2019-07-04');
  });

  it('übernimmt Angaben, Besetzung und Filmreihe', () => {
    const [movie] = h.all(['movie']);
    expect(movie?.title).toBe('Alpha (erkannt)');
    expect(movie?.sort_title).toBe('alpha erkannt');
    expect(h.store.items.creditsOf(movie?.id ?? '')).toHaveLength(40);
    expect(h.store.items.ratings(movie?.id ?? '')).toHaveLength(1);
    const [collection] = h.all(['collection']);
    expect(collection).toMatchObject({
      title: 'Die Reihe',
      scan_key: 'tmdb-collection-99',
      library_id: null,
    });
    expect(h.store.items.collectionsOf(movie?.id ?? '')).toEqual([
      collection?.id,
    ]);
  });

  it('überschreibt gesperrte Felder nie', async () => {
    const [movie] = h.all(['movie']);
    const id = movie?.id ?? '';
    h.store.items.patch(id, {
      title: 'Mein Titel',
      locked: JSON.stringify(['title']),
    });
    await h.library.refresh(id);
    expect(h.store.items.get(id)?.title).toBe('Mein Titel');
    await h.library.applyMatch(id, { provider: 'tmdb', providerId: '5' });
    expect(h.store.items.get(id)).toMatchObject({
      title: 'Mein Titel',
      match_state: 'manual',
    });
    expect(h.store.items.providerIds(id)).toEqual({ tmdb: '5' });
  });

  it('holt auf Wunsch alle Angaben neu und behält Handzuordnungen', async () => {
    const [movie] = h.all(['movie']);
    const id = movie?.id ?? '';
    const before = lookups.length;
    h.library.refreshAll();
    await h.library.scan();
    expect(lookups.slice(before).sort()).toEqual(['Die Serie', 'Mein Titel']);
    expect(h.store.items.get(id)?.match_state).toBe('manual');
    expect(h.store.settings.get('enrich.refresh', undefined)).toEqual([]);
  });

  it('liefert Treffer für die Handzuordnung', async () => {
    const [movie] = h.all(['movie']);
    expect(await h.library.searchMatches(movie?.id ?? '')).toEqual([
      {
        provider: 'tmdb',
        providerId: '5',
        title: 'Anderer',
        confidence: 0.4,
        poster: 'https://bild.test/p.jpg',
      },
    ]);
  });

  it('gibt später hinzugekommenen Folgen ihre Angaben', async () => {
    const before = lookups.length;
    const season = path.join(shows, 'Die Serie (2020)', 'Staffel 1');
    await video(path.join(season, 'Die Serie S01E05.mp4'), { seed: 8 });
    await h.library.scan();
    const fifth = h.all(['episode']).find((e) => e.number === 5);
    expect(fifth?.title).toBe('Titel 5');
    expect(lookups.length).toBe(before + 1);
  });

  it('behält die Serie, wenn ihr Ordner umbenannt wird', async () => {
    const [series] = h.all(['series']);
    await fs.rename(
      path.join(shows, 'Die Serie (2020)'),
      path.join(shows, 'Die Serie (2020) {tmdb-7}'),
    );
    await h.library.scan();
    expect(h.all(['series']).map((s) => s.id)).toEqual([series?.id]);
    expect(h.all(['episode'])).toHaveLength(3);
  });

  it('versucht Gestörtes erst nach einem Tag erneut', async () => {
    const lookup = vi.spyOn(metadata, 'lookup');
    lookup.mockRejectedValueOnce(new Error('offline'));
    const films = path.join(h.media, 'filme');
    await video(path.join(films, 'Beta (2002)', 'Beta (2002).mp4'), {
      seed: 9,
    });
    await h.library.scan();
    const beta = () => h.all(['movie']).find((m) => m.title.startsWith('Beta'));
    expect(beta()?.match_state).toBe('unmatched');
    await h.library.scan();
    expect(beta()?.match_state).toBe('unmatched');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 90_000_000);
    await h.library.scan();
    clock.mockRestore();
    lookup.mockRestore();
    expect(beta()?.match_state).toBe('matched');
  });
});
