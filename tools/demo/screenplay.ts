/** Drehbuch: Aufblende, Szenen in vier Akten, Abspann, manchmal eine Zugabe. */
import type { Film, Setting } from './catalog.js';
import { artwork } from './images.js';
import { randomFrom } from './paint.js';
import { sceneSvg } from './scenery.js';
import { textSvg } from './typeset.js';
import { FRAME_WIDTH, LOOP_SECONDS, PAN, type Scene } from './video.js';

const RENDER_WIDTH = FRAME_WIDTH + PAN;

export interface Plot {
  id: string;
  seed: string;
  settings: readonly Setting[];
  monochrome?: boolean;
}

/** Text, Schriftgröße, Farbe. */
type Line = [string, number, string];

/** Schwarzes Bild mit zentrierten Zeilen, für Vorspann und Abspann. */
export function card(
  key: string,
  height: number,
  lines: readonly Line[],
): Scene {
  const total = lines.reduce((sum, [, size]) => sum + size * 1.6, 0);
  let y = (height - total) / 2;
  const texts = lines.map(([text, size, color]) => {
    y += size * 1.6;
    return textSvg({ text, size, color, face: 'poster', spacing: 0.18 }, RENDER_WIDTH / 2, y);
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${RENDER_WIDTH}" height="${height}"><rect width="100%" height="100%" fill="#000000"/>${texts.join('')}</svg>`;
  return { key, loops: 1, calm: true, still: () => svg };
}

export function scenes(
  plot: Plot,
  height: number,
  count: number,
  loops: number,
  from = 0,
  to = 1,
): Scene[] {
  const random = randomFrom(`schnitt:${plot.id}:${plot.seed}`);
  const usable = Math.min(count, loops);
  const weights = Array.from({ length: usable }, () => Math.exp(random() * 1.8));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let spent = 0;
  let cumulated = 0;
  let previousAct = -1;
  let setting = 0;
  return weights.map((weight, index) => {
    cumulated += weight;
    // Vom laufenden Stand aus gerundet, damit die Gesamtlänge genau stimmt.
    const end = Math.max(spent + 1, Math.min(loops - (usable - index - 1), Math.round((cumulated / total) * loops)));
    const length = end - spent;
    spent = end;
    const position = from + (to - from) * (index / usable);
    const act = position < 0.25 ? 0 : position < 0.62 ? 1 : position < 0.88 ? 2 : 3;
    const fade = act !== previousAct;
    previousAct = act;
    // Ein Ort trägt mehrere Einstellungen, bevor es weitergeht.
    if (random() < 0.45) setting++;
    const place = plot.settings[setting % plot.settings.length] ?? 'room';
    const hero = index % Math.max(8, Math.floor(usable / 4)) === 5;
    const seed = `${plot.seed}-${index}`;
    return {
      key: seed,
      loops: length,
      fade,
      ...(plot.monochrome && { monochrome: true }),
      still: hero
        ? () => artwork(plot.id, RENDER_WIDTH, height, 0.5)
        : () => sceneSvg(plot.id, { setting: place, act, seed }, RENDER_WIDTH, height),
    };
  });
}

function credits(film: Film, height: number, loops: number): Scene[] {
  const grey = '#9a9a9a';
  const white = '#d8d8d8';
  const size = height / 17;
  // Getrennt vom Filtern, sonst gehen die Tupeltypen verloren.
  const all: Line[][] = [
    [['REGIE', size * 0.7, grey], [film.director.toUpperCase(), size, white], ['BUCH', size * 0.7, grey], ...film.writers.map((writer): Line => [writer.toUpperCase(), size, white])],
    ...[0, 3].map((start) => film.cast.slice(start, start + 3).flatMap(([name, role]): Line[] => [[role.toUpperCase(), size * 0.7, grey], [name.toUpperCase(), size, white]])),
    [['EINE PRODUKTION VON', size * 0.7, grey], [film.studio.toUpperCase(), size, white], [String(film.year), size, grey]],
    [[film.title.toUpperCase(), size * 1.2, white], ['ALLE FIGUREN UND EREIGNISSE SIND FREI ERFUNDEN', size * 0.6, grey]],
  ];
  const pages = all.filter((page) => page.length > 0);
  const each = Math.max(1, Math.floor(loops / pages.length));
  return pages.map((lines, index) => ({
    ...card(`abspann-${index}`, height, lines),
    loops: index === pages.length - 1 ? Math.max(1, loops - each * (pages.length - 1)) : each,
  }));
}

export interface Screenplay {
  theatrical: Scene[];
  directorsCut?: Scene[];
}

export function screenplay(film: Film, height: number): Screenplay {
  const perMinute = 60 / LOOP_SECONDS;
  const creditLoops = (film.postCredit ? 7 : 5) * perMinute;
  const extra = film.postCredit ? 9 : 0;
  const plot: Plot = {
    id: film.id,
    seed: 'film',
    settings: film.settings,
    ...(film.monochrome && { monochrome: true }),
  };
  const opening = card('studio', height, [
    [film.studio.toUpperCase(), height / 12, '#c9c9c9'],
    ['ZEIGT', height / 26, '#777777'],
  ]);
  const body = film.runtime * perMinute - 1 - creditLoops - extra;
  const main = scenes(plot, height, film.scenes, body);
  const tail = [
    ...credits(film, height, creditLoops),
    ...(film.postCredit
      ? scenes({ ...plot, seed: 'zugabe' }, height, 2, extra, 0.9, 1)
      : []),
  ];
  const theatrical = [opening, ...main, ...tail];
  if (!film.directorsCut) return { theatrical };
  const added = scenes(
    { ...plot, seed: 'lang' },
    height,
    6,
    (film.directorsCut - film.runtime) * perMinute,
    0.25,
    0.7,
  );
  const gap = Math.floor(main.length / added.length);
  const long = main.flatMap((scene, index) => {
    const insert = index % gap === gap - 1 ? added[Math.floor(index / gap)] : undefined;
    return insert ? [scene, insert] : [scene];
  });
  return { theatrical, directorsCut: [opening, ...long, ...tail] };
}

/** Kurzer Zusammenschnitt für Trailer und Bonusmaterial, je Szene zehn Sekunden. */
export function clip(film: Film, height: number, seed: string, count: number): Scene[] {
  return scenes(
    {
      id: film.id,
      seed,
      settings: film.settings,
      ...(film.monochrome && { monochrome: true }),
    },
    height,
    count,
    count,
    0.1,
    0.9,
  );
}
