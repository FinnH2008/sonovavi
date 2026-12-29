/**
 * Erzeugt eine Demo-Mediathek aus erfundenen Filmen und Serien:
 * `pnpm demo [Zielordner]`. Vorhandene Videos werden übersprungen.
 */
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { moodFor, writeBed, writeEpisodeAudio } from './audio.js';
import { FILMS, type Film } from './catalog.js';
import { limiter, type Limit } from './exec.js';
import { prepareFonts } from './fonts.js';
import { fanart, logo, poster } from './images.js';
import { airDate, episodeNfo, movieNfo, seriesNfo, subtitles } from './nfo.js';
import { card, clip, scenes, screenplay } from './screenplay.js';
import { SERIES, type Episode, type Series } from './series.js';
import sharp from 'sharp';
import type { Credits } from './typeset.js';
import { Encoder, FRAME_WIDTH, LOOP_SECONDS, PAN, renderStill, type Scene } from './video.js';

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Dateinamen ohne Zeichen, die irgendein Dateisystem übelnimmt. */
const safe = (name: string) => name.replace(/[/\\:*?"<>|]/g, '').trim();

const even = (value: number) => Math.round(value / 2) * 2;

interface Context {
  target: string;
  work: string;
  limit: Limit;
  done: (label: string) => void;
}

async function writeMissing(
  file: string,
  limit: Limit,
  paint: () => Promise<Buffer>,
): Promise<void> {
  if (await exists(file)) return;
  await limit(async () => writeFile(file, await paint()));
}

/** Trailer und Bonusmaterial: Ordnernamen, wie sie Jellyfin und Plex kennen. */
const EXTRAS: Readonly<Record<string, readonly [folder: string, title: string][]>> = {
  glasbucht: [
    ['behind the scenes', 'Die Spiegelung entsteht'],
    ['deleted scenes', 'Der zweite Sturm'],
  ],
  umlaufbahn: [
    ['interviews', 'Gespräch mit Mikael Orsten'],
    ['featurettes', 'Die Kapsel im Modell'],
  ],
  korallenherz: [['behind the scenes', 'Drehen unter Wasser']],
};

async function buildExtras(
  film: Film,
  name: string,
  folder: string,
  context: Context,
): Promise<void> {
  const extension = film.webm ? 'webm' : 'mkv';
  const clips: [file: string, seed: string, scenes: number][] = [
    [path.join(folder, `${name}-trailer.${extension}`), 'trailer', 6],
    ...(EXTRAS[film.id] ?? []).map(
      ([sub, title], index): [string, string, number] => [
        path.join(folder, sub, `${title}.${extension}`),
        `bonus-${index}`,
        9,
      ],
    ),
  ];
  const height = even(FRAME_WIDTH / film.aspect);
  for (const [file, seed, count] of clips) {
    if (await exists(file)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    const work = path.join(context.work, `${film.id}-${seed}`);
    await mkdir(work, { recursive: true });
    const sound = path.join(work, 'deu.ogg');
    await context.limit(() =>
      writeBed(sound, `${film.id}-${seed}`, count * LOOP_SECONDS, moodFor(film.genres, film.id)),
    );
    const encoder = new Encoder(work, film.webm ? 'vp9' : 'h264', height, context.limit);
    await encoder.assemble(
      clip(film, height, seed, count),
      [{ file: sound, language: 'deu', title: 'Deutsch' }],
      file,
    );
    await rm(work, { recursive: true });
  }
}

async function writeArtwork(
  folder: string,
  id: string,
  credits: Credits,
  withLogo: boolean,
  limit: Limit,
): Promise<void> {
  const images: [name: string, paint: () => Promise<Buffer>][] = [
    ['poster.jpg', () => poster(id, credits)],
    ['fanart.jpg', () => fanart(id)],
  ];
  if (withLogo) images.push(['logo.png', () => logo(id)]);
  for (const [name, paint] of images) {
    await writeMissing(path.join(folder, name), limit, paint);
  }
}

async function buildFilm(film: Film, context: Context): Promise<void> {
  const name = `${safe(film.title)} (${film.year})`;
  const folder = path.join(context.target, 'Filme', name);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'movie.nfo'), movieNfo(film));
  const credits = {
    stars: film.cast.slice(0, 3).map(([actor]) => actor),
    director: film.director,
    tagline: film.tagline,
  };
  await writeArtwork(folder, film.id, credits, film.logo === true, context.limit);

  const extension = film.webm ? 'webm' : 'mkv';
  const height = even(FRAME_WIDTH / film.aspect);
  const script = screenplay(film, height);
  const editions: [stem: string, scenes: Scene[], minutes: number][] = [
    [name, script.theatrical, film.runtime],
  ];
  if (script.directorsCut && film.directorsCut) {
    editions.push([`${name} {edition-Director's Cut}`, script.directorsCut, film.directorsCut]);
  }
  for (const [stem, , minutes] of editions) {
    await writeFile(path.join(folder, `${stem}.de.srt`), subtitles(film.lines, minutes, film.id));
    if (film.linesEn) {
      await writeFile(path.join(folder, `${stem}.en.srt`), subtitles(film.linesEn, minutes, film.id));
    }
  }

  const missing = [];
  for (const edition of editions) {
    if (!(await exists(path.join(folder, `${edition[0]}.${extension}`)))) missing.push(edition);
  }
  if (missing.length > 0) {
    const work = path.join(context.work, film.id);
    await mkdir(work, { recursive: true });
    const tracks = [{ language: 'deu', title: 'Deutsch', seed: film.id }];
    if (film.linesEn) tracks.push({ language: 'eng', title: 'English', seed: `${film.id}-en` });
    const audio = await Promise.all(
      tracks.map(async (track) => {
        const file = path.join(work, `${track.language}.ogg`);
        await context.limit(() => writeBed(file, track.seed, 90, moodFor(film.genres, track.seed)));
        return { ...track, file };
      }),
    );
    const encoder = new Encoder(work, film.webm ? 'vp9' : 'h264', height, context.limit);
    for (const [stem, list] of missing) {
      await encoder.assemble(list, audio, path.join(folder, `${stem}.${extension}`));
    }
    await rm(work, { recursive: true });
  }
  await buildExtras(film, name, folder, context);
  context.done(name);
}

/** Titelbild des Vorspanns: in jeder Folge dasselbe. */
function titleCard(series: Series, height: number): Scene {
  return {
    key: 'vorspann',
    loops: 2,
    fade: true,
    still: async () => {
      const width = FRAME_WIDTH + PAN;
      const emblem = await sharp(await logo(series.id))
        .resize(Math.round(width * 0.55), Math.round(height * 0.6), { fit: 'inside' })
        .toBuffer();
      const image = await sharp(await fanart(series.id))
        .resize(width, height)
        .modulate({ brightness: 0.75 })
        .composite([{ input: emblem, gravity: 'center' }])
        .png()
        .toBuffer();
      return image;
    },
  };
}

async function buildEpisode(
  series: Series,
  episode: Episode,
  season: number,
  number: number,
  folder: string,
  context: Context,
): Promise<void> {
  const code = `S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`;
  const stem = `${safe(series.title)} - ${code} - ${safe(episode.title)}`;
  const file = path.join(folder, `${stem}.mkv`);
  await writeFile(path.join(folder, `${stem}.nfo`), episodeNfo(series, episode, season, number));
  await writeFile(
    path.join(folder, `${stem}.de.srt`),
    subtitles(episode.lines, episode.runtime, `${series.id}${code}`),
  );
  const height = 480;
  const seed = `${code}-${airDate(series, season, number)}`;
  const body = scenes(
    { id: series.id, seed, settings: series.settings },
    height,
    Math.round(episode.runtime * 0.6),
    episode.runtime * (60 / LOOP_SECONDS) - 2 - 6,
  );
  const thumb = path.join(folder, `${stem}-thumb.jpg`);
  const picture = body[Math.floor(body.length * 0.4)];
  if (picture && !(await exists(thumb))) {
    const png = path.join(context.work, `${series.id}-${code}.png`);
    await context.limit(async () => {
      await renderStill(picture, png);
      await sharp(png).resize(640, 360).jpeg({ quality: 86 }).toFile(thumb);
    });
  }
  if (!(await exists(file))) {
    const work = path.join(context.work, `${series.id}-${code}`);
    await mkdir(work, { recursive: true });
    const sound = path.join(work, 'deu.ogg');
    await context.limit(() =>
      writeEpisodeAudio(sound, series.motif, `${series.id}${code}`, episode.runtime * 60, moodFor(series.genres, series.id)),
    );
    const end = card('ende', height, [
      [series.title.toUpperCase(), 44, '#d8d8d8'],
      [`EINE SERIE VON ${series.creator.toUpperCase()}`, 22, '#8a8a8a'],
    ]);
    const encoder = new Encoder(work, 'h264', height, context.limit);
    await encoder.assemble(
      [titleCard(series, height), ...body, { ...end, loops: 6 }],
      [{ file: sound, language: 'deu', title: 'Deutsch' }],
      file,
    );
    await rm(work, { recursive: true });
  }
  context.done(stem);
}

async function buildSeries(series: Series, context: Context): Promise<void> {
  const root = path.join(context.target, 'Serien', safe(series.title));
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'tvshow.nfo'), seriesNfo(series));
  const credits = {
    stars: series.cast.slice(0, 3).map(([actor]) => actor),
    director: series.creator,
    tagline: series.tagline,
  };
  await writeArtwork(root, series.id, credits, series.logo === true, context.limit);
  const episodes: Promise<void>[] = [];
  for (const [index, list] of series.seasons.entries()) {
    const season = index + 1;
    const label = String(season).padStart(2, '0');
    const folder = path.join(root, `Staffel ${label}`);
    await mkdir(folder, { recursive: true });
    await writeMissing(path.join(root, `season${label}-poster.jpg`), context.limit, () =>
      poster(series.id, credits, `STAFFEL ${season}`),
    );
    episodes.push(
      ...list.map((episode, at) => buildEpisode(series, episode, season, at + 1, folder, context)),
    );
  }
  await Promise.all(episodes);
}

async function main(): Promise<void> {
  const began = Date.now();
  const target = path.resolve(process.argv[2] ?? 'demo');
  const work = path.join(target, '.arbeit');
  // Reste eines abgebrochenen Laufs sind wertlos.
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await prepareFonts(work);
  sharp.concurrency(1);

  const total = FILMS.length + SERIES.flatMap((series) => series.seasons.flat()).length;
  let count = 0;
  const context: Context = {
    target,
    work,
    limit: limiter(),
    done: (label) => {
      count++;
      const seconds = Math.round((Date.now() - began) / 1000);
      console.log(`[${String(count).padStart(2)}/${total}] ${seconds} s  ${label}`);
    },
  };

  // Wenige Werke zugleich, damit nie viele halbfertige Zwischendateien liegen.
  const works = limiter(3);
  await Promise.all([
    ...FILMS.map((film) => works(() => buildFilm(film, context))),
    ...SERIES.map((series) => buildSeries(series, context)),
  ]);
  await rm(work, { recursive: true });
  console.log(`Fertig in ${Math.round((Date.now() - began) / 1000)} s: ${target}`);
}

await main();
