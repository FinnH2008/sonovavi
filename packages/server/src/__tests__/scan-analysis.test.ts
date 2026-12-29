import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, srt, video, waitFor, type Harness } from './scan-helpers.js';

/** Lang genug, dass vor dem Schlussstück im Suchfenster noch Eigenes liegt. */
const DURATION = 160;

/** Tonfolge, die sich je nach `step` deutlich unterscheidet. */
const tune = (step: number, seconds: number, label: string) =>
  `aevalsrc='0.4*sin(2*PI*t*220*pow(2,mod(floor(t*3)*${step},13)/12))+0.2*sin(2*PI*t*330*pow(2,mod(floor(t*2)*${step},11)/12))':s=22050:d=${seconds}[${label}]`;

/** Eigener Anfang, gemeinsames Titelstück, eigener Mittelteil, gemeinsamer Schluss. */
function episodeAudio(lead: number, own: number): string {
  const middle = DURATION - lead - 20 - 20;
  const parts = [
    ...(lead ? [tune(own + 1, lead, 'a')] : []),
    tune(5, 20, 'b'),
    tune(own, middle, 'c'),
    tune(7, 20, 'd'),
  ];
  const labels = `${lead ? '[a]' : ''}[b][c][d]`;
  return `${parts.join(';')};${labels}concat=n=${parts.length}:v=0:a=1`;
}

describe('Hintergrund-Analyse', () => {
  let h: Harness;
  let busy = true;

  beforeAll(async () => {
    h = await harness({ analysis: true, isBusy: () => busy });
    const season = path.join(h.media, 'serien', 'Funk', 'Staffel 1');
    for (const [n, lead, own] of [
      [1, 0, 2],
      [2, 3, 3],
      [3, 0, 9],
    ] as const) {
      await video(path.join(season, `Funk S01E0${n}.mp4`), {
        seconds: DURATION,
        seed: n,
        audio: episodeAudio(lead, own),
      });
    }
    const films = path.join(h.media, 'filme', 'Zitat (2003)');
    const chapters = path.join(h.base, 'kapitel.txt');
    await fs.writeFile(
      chapters,
      ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Vorspann\n' +
        '[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=30000\ntitle=Kapitel 2\n' +
        '[CHAPTER]\nTIMEBASE=1/1000\nSTART=30000\nEND=40000\ntitle=Abspann\n',
    );
    await video(path.join(films, 'Zitat (2003).mkv'), {
      seconds: 40,
      seed: 4,
      extra: [
        '-i',
        chapters,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-map_chapters',
        '2',
      ],
    });
    await srt(path.join(films, 'Zitat (2003).de.srt'), [
      'Ich komme wieder',
      'Schau mir in die Augen',
    ]);
    await srt(path.join(films, 'Zitat (2003).en.srt'), ['Make my day']);
    await srt(path.join(films, 'Zitat (2003).fr.srt'), ['Bonjour tristesse']);
    h.store.libraries.create({
      name: 'Serien',
      kind: 'shows',
      paths: [path.join(h.media, 'serien')],
    });
    h.store.libraries.create({
      name: 'Filme',
      kind: 'movies',
      paths: [path.join(h.media, 'filme')],
    });
    h.library.start();
    await h.library.scan();
  }, 300_000);
  afterAll(() => h.close());

  const files = () =>
    h
      .all(['movie', 'episode'])
      .flatMap((item) => h.store.files.ofItem(item.id));

  it('wartet, solange umgewandelt wird', async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(h.library.status().analysis).toMatchObject({ done: 0, total: 4 });
    busy = false;
    await waitFor(() => h.library.status().analysis.done === 4, 200_000);
    expect(h.library.status().analysis.failed).toBe(0);
    expect(files().every((file) => !file.analysisError)).toBe(true);
  }, 240_000);

  it('speichert Lichtspur, Schlüsselbilder und Vorschaubilder', async () => {
    const file = files()[0];
    const light = h.store.files.light(file?.id ?? '');
    expect(light?.colors).toHaveLength(720);
    expect(light?.keyframes?.readUInt32LE(0)).toBe(0);
    expect((light?.keyframes?.length ?? 0) / 4).toBeGreaterThan(5);
    expect(h.store.files.trickplayOf(file?.id ?? '')?.count).toBeGreaterThan(0);
    await expect(
      fs.stat(path.join(h.paths.trickplay, file?.id ?? '', '0.jpg')),
    ).resolves.toBeDefined();
    expect(h.events.some((e) => e.type === 'analysis' && e.finished)).toBe(
      true,
    );
  });

  it('nimmt Kapitelmarken als Vorspann und Abspann', () => {
    const [movie] = h.all(['movie']);
    const file = h.store.files.ofItem(movie?.id ?? '')[0];
    expect(h.store.files.segments(file?.id ?? '')).toMatchObject([
      { kind: 'intro', start_ms: 0, end_ms: 5000, source: 'chapters' },
      { kind: 'outro', start_ms: 30000, source: 'chapters' },
    ]);
  });

  it('macht Untertitel auf Deutsch und Englisch durchsuchbar', () => {
    const viewer = { userId: '', maxAge: null, libraryIds: null };
    const hits = (query: string) =>
      h.store.files.searchQuotes(query, viewer).map((hit) => hit.language);
    expect(hits('komme wieder')).toEqual(['ger']);
    expect(hits('make my day')).toEqual(['eng']);
    expect(hits('tristesse')).toEqual([]);
  });

  it('findet Titelmusik und Abspannlied der Staffel', () => {
    const episodes = h
      .all(['episode'])
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    const marks = episodes.map((episode) => {
      const file = h.store.files.ofItem(episode.id)[0];
      return h.store.files.segments(file?.id ?? '');
    });
    const intros = marks.map((list) => list.find((s) => s.kind === 'intro'));
    expect(intros.map((s) => s?.source)).toEqual(['audio', 'audio', 'audio']);
    expect(intros[0]?.start_ms).toBe(0);
    expect(intros[1]?.start_ms).toBeGreaterThan(1000);
    expect(intros[1]?.start_ms).toBeLessThan(5000);
    for (const intro of intros) {
      const length = (intro?.end_ms ?? 0) - (intro?.start_ms ?? 0);
      expect(length).toBeGreaterThan(15_000);
      expect(length).toBeLessThan(23_000);
    }
    for (const list of marks) {
      const outro = list.find((s) => s.kind === 'outro');
      expect(outro?.source).toBe('audio');
      // Künstliche Töne gleichen sich auch kurz davor; die Ränder sind unscharf.
      expect(outro?.start_ms).toBeGreaterThan(130_000);
      expect(outro?.start_ms).toBeLessThan(143_000);
      expect(outro?.end_ms).toBe(DURATION * 1000);
    }
  });
});
