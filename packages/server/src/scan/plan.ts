import {
  detectExtra,
  detectQuality,
  matchKey,
  parseEpisodeName,
  parseMovieName,
  parseSeasonFolder,
  parseSeriesFolder,
  titleSimilarity,
  type ExtraKind,
  type LibraryKind,
  type ParsedEpisode,
  type ParsedMovie,
} from '@sonovavi/core';
import type { FoundFile } from './walk.js';

/** Was aus einer Datei werden soll. */
export type PlannedTitle = {
  key: string;
  title: string;
  ids: Record<string, string>;
  year?: number;
  /** Wahr, wenn der Dateiname nichts Brauchbares hergab. */
  unnamed?: boolean;
} & (
  | { type: 'movie' | 'video'; premiereDate?: string }
  | {
      type: 'extra';
      extraKind: ExtraKind;
      /** scan_key und Typ des Films oder der Serie. */
      owner: { type: 'movie' | 'series'; key: string };
    }
  | {
      type: 'episode';
      series: { key: string; title: string; year?: number };
      season: number;
      episode: number;
      episodeEnd?: number;
      airDate?: string;
    }
);

export interface PlannedFile {
  file: FoundFile;
  target: PlannedTitle;
  part?: number;
  edition?: string;
  quality?: string;
}

/** Kameras vergeben Namen, die nichts über den Inhalt sagen. */
const CAMERA =
  /^(?:(?:vid|mov|img|mvi|dsc|dscf|gopr|gh\d|pxl|clip|video|movie|film)?[\s_-]*\d*[\s_-]*\d*)$/i;

const readable = (name: string) =>
  (/\s/.test(name) ? name.replace(/_+/g, ' ') : name.replace(/[._]+/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const movieKey = (folder: string, parsed: ParsedMovie) =>
  `${folder}|${matchKey(parsed.title)}|${parsed.year ?? ''}`;

function planVideo(file: FoundFile): PlannedFile {
  const title = readable(file.stem);
  const date = /(?:^|\D)((?:19|20)\d\d)[-_. ]?(\d\d)[-_. ]?(\d\d)(?!\d)/.exec(
    file.stem,
  );
  const month = Number(date?.[2]);
  const day = Number(date?.[3]);
  const premiereDate =
    date && month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? `${date[1]}-${date[2]}-${date[3]}`
      : undefined;
  return {
    file,
    target: {
      type: 'video',
      key: [...file.segments, file.stem].join('/'),
      title: title || file.stem,
      ids: {},
      unnamed: CAMERA.test(file.stem),
      ...(premiereDate && {
        premiereDate,
        year: Number(premiereDate.slice(0, 4)),
      }),
    },
  };
}

const groupBy = <T>(items: readonly T[], key: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = key(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return groups;
};

function planExtra(
  file: FoundFile,
  extra: { kind: ExtraKind; title: string },
  owner: { type: 'movie' | 'series'; key: string },
): PlannedFile {
  return {
    file,
    target: {
      type: 'extra',
      key: [...file.segments, file.stem].join('/'),
      title: extra.title || readable(file.stem),
      ids: {},
      extraKind: extra.kind,
      owner,
    },
  };
}

function planMovies(files: readonly FoundFile[]): PlannedFile[] {
  const result: PlannedFile[] = [];
  const extras: {
    file: FoundFile;
    folder: string;
    kind: ExtraKind;
    title: string;
  }[] = [];
  const mains: FoundFile[] = [];
  const occupied = new Set(
    files
      .filter((file) => !detectExtra(file.stem, file.segments.at(-1)))
      .map((file) => file.segments.join('/')),
  );

  for (const file of files) {
    const parent = file.segments.at(-1);
    const above = file.segments.slice(0, -1).join('/');
    // Ein Ordner „Shorts“ ohne Film darüber ist eine eigene Rubrik.
    const inFolder = parent && occupied.has(above) ? parent : undefined;
    const extra = detectExtra(file.stem, inFolder);
    if (!extra) mains.push(file);
    else {
      const folder = detectExtra(file.stem) ? file.segments.join('/') : above;
      extras.push({ file, folder, ...extra });
    }
  }

  /** Filme je Ordner, um Bonusmaterial zuzuordnen. */
  const byFolder = new Map<string, { key: string; stem: string }[]>();
  for (const [folder, group] of groupBy(mains, (file) =>
    file.segments.join('/'),
  )) {
    const folderName = group[0]?.segments.at(-1);
    const own = group.map((file) => ({
      file,
      parsed: parseMovieName(file.stem),
    }));
    let shared = false;
    if (folderName) {
      const named = parseMovieName(folderName);
      const distinct = new Set(
        own.map(({ parsed }) => `${matchKey(parsed.title)}|${parsed.year}`),
      );
      shared =
        distinct.size === 1 ||
        (named.year !== undefined &&
          own.every(
            ({ parsed }) =>
              (!parsed.year || parsed.year === named.year) &&
              titleSimilarity(parsed.title, named.title) >= 0.6,
          ));
    }
    for (const { file, parsed: alone } of own) {
      const parsed = shared ? parseMovieName(file.stem, folderName) : alone;
      const key = movieKey(folder, parsed);
      result.push({
        file,
        target: {
          type: 'movie',
          key,
          title: parsed.title,
          ids: parsed.ids,
          unnamed: CAMERA.test(parsed.title),
          ...(parsed.year && { year: parsed.year }),
        },
        ...(parsed.part && { part: parsed.part }),
        ...(parsed.edition && { edition: parsed.edition }),
        ...(parsed.quality && { quality: parsed.quality }),
      });
      const list = byFolder.get(folder) ?? [];
      list.push({ key, stem: file.stem });
      byFolder.set(folder, list);
    }
  }

  for (const extra of extras) {
    const movies = byFolder.get(extra.folder) ?? [];
    const owner =
      movies.find((movie) =>
        matchKey(extra.file.stem).startsWith(matchKey(movie.stem)),
      ) ?? movies[0];
    // Ohne zugehörigen Film bleibt die Datei ein eigener Film.
    if (owner) {
      result.push(
        planExtra(extra.file, extra, { type: 'movie', key: owner.key }),
      );
    } else {
      const parsed = parseMovieName(extra.file.stem);
      result.push({
        file: extra.file,
        target: {
          type: 'movie',
          key: movieKey(extra.folder, parsed),
          title: parsed.title,
          ids: parsed.ids,
          ...(parsed.year && { year: parsed.year }),
        },
      });
    }
  }
  return result;
}

function seriesOf(file: FoundFile, parsed?: ParsedEpisode) {
  const folder = file.segments[0];
  if (folder && parseSeasonFolder(folder) === undefined) {
    const series = parseSeriesFolder(folder);
    return { key: folder, ...series };
  }
  if (!parsed) return undefined;
  return {
    key: matchKey(parsed.seriesTitle),
    title: parsed.seriesTitle,
    ids: parsed.ids,
    ...(parsed.year && { year: parsed.year }),
  };
}

function planShows(files: readonly FoundFile[]): PlannedFile[] {
  return files.flatMap((file): PlannedFile[] => {
    const parsed = parseEpisodeName(file.stem, file.segments);
    const extra = detectExtra(file.stem, file.segments.at(-1));
    if (extra && !/s\d{1,4}[\s._-]*e\d{1,4}/i.test(file.stem)) {
      const owner = seriesOf(file);
      return owner
        ? [planExtra(file, extra, { type: 'series', key: owner.key })]
        : [];
    }
    if (!parsed) return [];
    const series = seriesOf(file, parsed);
    if (!series) return [];
    const { ids, ...info } = series;
    const quality = detectQuality(file.stem);
    return [
      {
        file,
        target: {
          type: 'episode',
          key: `${series.key}#${parsed.season}x${parsed.episode}`,
          title: parsed.title ?? `Folge ${parsed.episode}`,
          ids,
          series: info,
          season: parsed.season,
          episode: parsed.episode,
          ...(parsed.episodeEnd && { episodeEnd: parsed.episodeEnd }),
          ...(parsed.airDate && { airDate: parsed.airDate }),
        },
        ...(quality && { quality }),
      },
    ];
  });
}

export function planFiles(
  kind: LibraryKind,
  files: readonly FoundFile[],
): PlannedFile[] {
  if (kind === 'movies') return planMovies(files);
  if (kind === 'shows') return planShows(files);
  return files.map(planVideo);
}
