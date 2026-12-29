/** Kodi-Beschreibungsdateien und Untertitel. */
import type { CastEntry, Film } from './catalog.js';
import type { Episode, Series } from './series.js';
import { randomFrom } from './paint.js';

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const tag = (name: string, value: string | number) =>
  `  <${name}>${escape(String(value))}</${name}>`;

const document = (root: string, lines: readonly string[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${root}>\n${lines.join('\n')}\n</${root}>\n`;

function ratings(value: number, votes: number, critics?: number): string {
  const rating = (name: string, max: number, score: number, count: number, main: boolean) =>
    `    <rating name="${name}" max="${max}" default="${main}"><value>${score}</value><votes>${count}</votes></rating>`;
  return [
    '  <ratings>',
    rating('imdb', 10, value, votes, true),
    ...(critics === undefined
      ? []
      : [rating('tomatometerallcritics', 100, critics, Math.round(votes / 40), false)]),
    '  </ratings>',
  ].join('\n');
}

const actors = (cast: readonly CastEntry[]) =>
  cast.map(
    ([name, role], order) =>
      `  <actor><name>${escape(name)}</name><role>${escape(role)}</role><order>${order}</order></actor>`,
  );

export function movieNfo(film: Film): string {
  return document('movie', [
    tag('title', film.title),
    tag('originaltitle', film.originalTitle ?? film.title),
    tag('year', film.year),
    tag('premiered', film.premiered),
    tag('plot', film.plot),
    tag('tagline', film.tagline),
    tag('runtime', film.runtime),
    tag('mpaa', `FSK ${film.fsk}`),
    ...film.genres.map((genre) => tag('genre', genre)),
    tag('director', film.director),
    ...film.writers.map((writer) => tag('credits', writer)),
    ...actors(film.cast),
    ratings(film.rating, film.votes, film.critics),
    ...(film.set ? [`  <set><name>${escape(film.set)}</name></set>`] : []),
    tag('studio', film.studio),
    tag('country', film.country),
  ]);
}

export function seriesNfo(series: Series): string {
  return document('tvshow', [
    tag('title', series.title),
    tag('originaltitle', series.title),
    tag('year', series.year),
    tag('premiered', `${series.year}-09-01`),
    tag('plot', series.plot),
    tag('tagline', series.tagline),
    tag('mpaa', `FSK ${series.fsk}`),
    ...series.genres.map((genre) => tag('genre', genre)),
    tag('director', series.creator),
    ...actors(series.cast),
    ratings(series.rating, series.votes),
    tag('studio', series.studio),
    tag('country', 'Deutschland'),
  ]);
}

export function airDate(series: Series, season: number, episode: number): string {
  const day = new Date(Date.UTC(series.year + season - 1, 8, 1 + (episode - 1) * 7));
  return day.toISOString().slice(0, 10);
}

export function episodeNfo(
  series: Series,
  episode: Episode,
  season: number,
  number: number,
): string {
  return document('episodedetails', [
    tag('title', episode.title),
    tag('showtitle', series.title),
    tag('season', season),
    tag('episode', number),
    tag('aired', airDate(series, season, number)),
    tag('plot', episode.plot),
    tag('runtime', episode.runtime),
    tag('director', series.creator),
    ...actors(series.cast),
  ]);
}

function clock(ms: number): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** Verteilt die Zeilen der Reihe nach über die Laufzeit, ohne den Abspann. */
export function subtitles(
  lines: readonly string[],
  minutes: number,
  seed: string,
): string {
  const random = randomFrom(`zeilen:${seed}`);
  const start = 40_000;
  const step = ((minutes - 7) * 60_000 - start) / lines.length;
  return lines
    .map((line, index) => {
      const from = Math.round(start + step * (index + random() * 0.7));
      const to = from + 1800 + line.length * 45;
      return `${index + 1}\n${clock(from)} --> ${clock(to)}\n${line}\n`;
    })
    .join('\n');
}
