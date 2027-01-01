/**
 * Ordnet fremde Titel den eigenen zu: erst über IMDb, TMDB und TVDB, dann über
 * Titel und Jahr, Folgen über Serie, Staffel und Nummer.
 */
import type { CatalogItem } from '@sonovavi/db';
import type { SourceItem } from './source.js';

const PROVIDERS = ['imdb', 'tmdb', 'tvdb'] as const;

const normalize = (title: string): string =>
  title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('&', 'und')
    .replace(/[^\p{L}\p{N}]+/gu, '');

const kindOf = (item: CatalogItem): SourceItem['kind'] =>
  item.type === 'series'
    ? 'series'
    : item.type === 'episode'
      ? 'episode'
      : 'movie';

function add<T>(map: Map<string, T[]>, key: string, value: T) {
  const entry = map.get(key);
  if (!entry) map.set(key, [value]);
  else if (!entry.includes(value)) entry.push(value);
}

export function createMatcher(
  catalog: readonly CatalogItem[],
  sources: ReadonlyMap<string, SourceItem>,
) {
  const byId = new Map<string, CatalogItem[]>();
  const byTitle = new Map<string, CatalogItem[]>();
  const byNumber = new Map<string, CatalogItem[]>();
  for (const item of catalog) {
    const kind = kindOf(item);
    for (const provider of PROVIDERS) {
      const value = item.ids[provider];
      if (value) add(byId, `${kind}:${provider}:${value}`, item);
    }
    if (kind !== 'episode') {
      for (const title of [item.title, item.original_title]) {
        const name = title ? normalize(title) : '';
        if (name) add(byTitle, `${kind}:${name}`, item);
      }
    } else if (item.season_number !== null && item.number !== null) {
      // Eine Datei mit mehreren Folgen gilt für jede davon.
      const last = Math.min(item.number_end ?? item.number, item.number + 50);
      for (let n = item.number; n <= last; n += 1) {
        add(
          byNumber,
          `${item.series_id ?? ''}:${String(item.season_number)}:${String(n)}`,
          item,
        );
      }
    }
  }

  const direct = (source: SourceItem): CatalogItem[] => {
    for (const provider of PROVIDERS) {
      const value = source.ids[provider];
      const found = value && byId.get(`${source.kind}:${provider}:${value}`);
      if (found) return found;
    }
    return [];
  };

  const byName = (source: SourceItem): CatalogItem[] => {
    const named = new Set(
      [source.title, source.originalTitle].flatMap((title) =>
        title ? (byTitle.get(`${source.kind}:${normalize(title)}`) ?? []) : [],
      ),
    );
    // Widerspricht eine Kennung, ist es ein anderer Titel gleichen Namens.
    const possible = [...named].filter((item) =>
      PROVIDERS.every(
        (p) => !source.ids[p] || !item.ids[p] || source.ids[p] === item.ids[p],
      ),
    );
    const sameYear = possible.filter(
      (item) => source.year !== undefined && item.year === source.year,
    );
    if (sameYear.length) return sameYear;
    // Fehlt ein Jahr, zählt der Titel nur, wenn er eindeutig ist.
    const [only, ...others] = possible;
    return only && !others.length && (!source.year || !only.year) ? [only] : [];
  };

  const seriesCache = new Map<string, CatalogItem[]>();
  const seriesOf = (source: SourceItem): CatalogItem[] => {
    const key = source.seriesKey ?? `title:${source.seriesTitle ?? ''}`;
    let found = seriesCache.get(key);
    if (!found) {
      const series: SourceItem | undefined =
        (source.seriesKey ? sources.get(source.seriesKey) : undefined) ??
        (source.seriesTitle
          ? { kind: 'series', title: source.seriesTitle, ids: {} }
          : undefined);
      found = series ? match(series) : [];
      seriesCache.set(key, found);
    }
    return found;
  };

  function match(source: SourceItem): CatalogItem[] {
    const found = direct(source);
    if (found.length) return found;
    if (source.kind !== 'episode') return byName(source);
    const { season, episode } = source;
    if (season === undefined || episode === undefined) return [];
    return seriesOf(source).flatMap(
      (series) =>
        byNumber.get(`${series.id}:${String(season)}:${String(episode)}`) ?? [],
    );
  }
  return match;
}
