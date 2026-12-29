import { describe, expect, it } from 'vitest';
import { createStore, type Viewer } from '../index.js';

function setup() {
  const store = createStore(':memory:');
  const user = store.users.create({
    name: 'Mia',
    passwordHash: null,
    isAdmin: true,
  });
  const library = store.libraries.create({
    name: 'Filme',
    kind: 'movies',
    paths: ['/f'],
  });
  const shows = store.libraries.create({
    name: 'Serien',
    kind: 'shows',
    paths: ['/s'],
  });
  const viewer: Viewer = { userId: user.id, maxAge: null, libraryIds: null };
  const movie = (title: string, extra = {}) => {
    const item = store.items.create({
      type: 'movie',
      title,
      library_id: library.id,
      scan_key: title,
      ...extra,
    });
    const file = store.files.create({
      itemId: item.id,
      path: `/f/${title}.mkv`,
      size: 1,
      mtimeMs: 1,
    });
    return { item, file };
  };
  const show = (title: string, episodes: number) => {
    const series = store.items.create({
      type: 'series',
      title,
      library_id: shows.id,
    });
    const season = store.items.create({
      type: 'season',
      title: 'Staffel 1',
      library_id: shows.id,
      parent_id: series.id,
      series_id: series.id,
      number: 1,
      season_number: 1,
    });
    const list = Array.from({ length: episodes }, (_, index) => {
      const item = store.items.create({
        type: 'episode',
        title: `Folge ${index + 1}`,
        library_id: shows.id,
        parent_id: season.id,
        series_id: series.id,
        season_number: 1,
        number: index + 1,
      });
      store.files.create({
        itemId: item.id,
        path: `/s/${title}${index}`,
        size: 1,
        mtimeMs: 1,
      });
      return item;
    });
    return { series, season, list };
  };
  return { store, user, viewer, library, shows, movie, show };
}

describe('Katalog', () => {
  it('sucht ohne Umlaute, sortiert ohne Artikel und zählt', () => {
    const { store, viewer, movie } = setup();
    movie('Der Räuber Hotzenplotz');
    movie('Zebra');
    movie('Das Boot');
    expect(
      store.items.list({ search: 'rauber hotz' }, viewer).map((i) => i.title),
    ).toEqual(['Der Räuber Hotzenplotz']);
    expect(
      store.items.list({ types: ['movie'] }, viewer).map((i) => i.title),
    ).toEqual(['Das Boot', 'Der Räuber Hotzenplotz', 'Zebra']);
    expect(store.items.count({ search: '"; DROP' }, viewer)).toBe(0);
  });

  it('versteckt Titel über der Altersgrenze und fremde Bibliotheken', () => {
    const { store, viewer, movie, shows } = setup();
    movie('Kinderfilm', { rating_age: 6 });
    movie('Horror', { rating_age: 18 });
    movie('Ohne Angabe');
    const child = { ...viewer, maxAge: 12 };
    expect(store.items.list({}, child).map((i) => i.title)).toEqual([
      'Kinderfilm',
    ]);
    expect(store.items.list({}, { ...viewer, libraryIds: [shows.id] })).toEqual(
      [],
    );
  });

  it('merkt sich Genres, Menschen und Bilder', () => {
    const { store, viewer, movie } = setup();
    const { item } = movie('Sintel');
    store.items.setTags(item.id, 'genre', ['Fantasy', 'Animation', 'Fantasy']);
    store.items.setCredits(item.id, [
      { name: 'Halina Reijn', kind: 'actor', role: 'Sintel' },
      { name: 'Colin Levy', kind: 'director' },
    ]);
    expect(store.items.listTags(['genre'], viewer).map((t) => t.count)).toEqual(
      [1, 1],
    );
    const [reijn] = store.items.creditsOf(item.id);
    expect(reijn?.role).toBe('Sintel');
    expect(
      store.items.list({ personIds: [reijn?.person_id ?? ''] }, viewer),
    ).toHaveLength(1);
  });
});

describe('Weiterschauen', () => {
  it('merkt die Stelle, erkennt das Ende und den Abspann', () => {
    const { store, user, movie } = setup();
    const { item } = movie('Film');
    const save = (positionMs: number, creditsStartMs?: number) =>
      store.watching.saveProgress({
        userId: user.id,
        itemId: item.id,
        positionMs,
        durationMs: 6_000_000,
        ...(creditsStartMs && { creditsStartMs }),
        final: false,
      });
    save(10_000);
    expect(store.watching.get(user.id, item.id)?.position_ms).toBe(0);
    save(3_000_000);
    expect(store.watching.resumeIds(user.id, 5)).toEqual([item.id]);
    expect(save(5_000_000, 4_900_000).finished).toBe(true);
    expect(store.watching.get(user.id, item.id)).toMatchObject({
      played: 1,
      play_count: 1,
      position_ms: 0,
    });
    expect(store.watching.resumeIds(user.id, 5)).toEqual([]);
  });

  it('findet die nächste Folge und die offenen Folgen', () => {
    const { store, user, viewer, show } = setup();
    const { series, season, list } = show('Dark', 3);
    expect(store.watching.nextUp(user.id, 5)).toEqual([]);
    store.watching.setPlayed(user.id, list[0]?.id ?? '', true);
    expect(store.watching.nextUp(user.id, 5)[0]?.id).toBe(list[1]?.id);
    expect(store.items.getListed(series.id, viewer)?.unplayed_count).toBe(2);
    store.watching.setPlayed(user.id, season.id, true);
    expect(
      store.items.list({ types: ['series'], played: true }, viewer),
    ).toHaveLength(1);
    expect(store.watching.nextUp(user.id, 5)).toEqual([]);
    expect(store.watching.neighbours(list[1]?.id ?? '')).toEqual({
      previous: list[0]?.id,
      next: list[2]?.id,
    });
  });
});

describe('Zitate', () => {
  it('findet eine Zeile mit ihrer Stelle', () => {
    const { store, viewer, movie } = setup();
    const { item, file } = movie('Sintel');
    store.files.saveCues(file.id, item.id, 'ger', [
      {
        startMs: 107_250,
        endMs: 110_480,
        text: 'Diese Klinge birgt eine\nfinstere Vergangenheit.',
      },
    ]);
    expect(store.files.searchQuotes('finstere verg', viewer)[0]).toMatchObject({
      item_id: item.id,
      start_ms: 107_250,
    });
    expect(
      store.files.searchQuotes('finstere', { ...viewer, maxAge: 6 }),
    ).toEqual([]);
  });
});
