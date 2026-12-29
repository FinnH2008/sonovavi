import type { Rating } from './domain.js';

const LABELS: Record<string, number> = {
  // USA, Kino und Fernsehen
  G: 0,
  PG: 6,
  'PG-13': 12,
  R: 16,
  'NC-17': 18,
  'TV-Y': 0,
  'TV-Y7': 6,
  'TV-G': 0,
  'TV-PG': 6,
  'TV-14': 12,
  'TV-MA': 16,
  // Großbritannien
  U: 0,
  '12A': 12,
  APPROVED: 0,
  PASSED: 0,
  NR: 18,
  UNRATED: 18,
};

/** Übersetzt eine Freigabe in ein Mindestalter. */
export function ratingAge(label?: string | null): number | undefined {
  if (!label) return undefined;
  const text = label.trim().toUpperCase();
  const direct = LABELS[text];
  if (direct !== undefined) return direct;
  const digits = /(\d{1,2})/.exec(text)?.[1];
  return digits === undefined ? undefined : Math.min(18, Number(digits));
}

/** Einheitliche Schreibweise: Altersangaben aus Deutschland werden „FSK 16“. */
export function normalizeRating(
  label: string | undefined,
  country = 'DE',
): string | undefined {
  if (!label) return undefined;
  const text = label.trim();
  if (!text) return undefined;
  if (country === 'DE' && /^\d{1,2}$/.test(text)) return `FSK ${text}`;
  const german = /^(?:FSK|DE)[-\s:]*(\d{1,2})$/i.exec(text)?.[1];
  return german ? `FSK ${german}` : text;
}

/** Bekannte Wertungen: Anzeigename, Gruppe und Schreibweise. */
const RATING_KINDS: Record<
  string,
  { label: string; critics?: true; percent?: true }
> = {
  'Rotten Tomatoes': {
    label: 'Rotten Tomatoes',
    critics: true,
    percent: true,
  },
  Metacritic: { label: 'Metacritic', critics: true },
  RogerEbert: { label: 'RogerEbert.com', critics: true },
  'Rotten Tomatoes Audience': { label: 'Rotten Tomatoes', percent: true },
  'Metacritic User': { label: 'Metacritic' },
  Trakt: { label: 'Trakt', percent: true },
  AniList: { label: 'AniList', percent: true },
};

const RATING_ORDER = [
  'Rotten Tomatoes',
  'Metacritic',
  'RogerEbert',
  'IMDb',
  'Rotten Tomatoes Audience',
  'Letterboxd',
  'Metacritic User',
  'Trakt',
  'TMDB',
];

export interface ShownRating {
  source: string;
  label: string;
  /** Wert in der Schreibweise der Quelle, etwa „97 %“ oder „8,1 / 10“. */
  text: string;
  votes?: number;
  provider?: string;
}

/** Teilt Wertungen in Kritik und Publikum, in fester Reihenfolge. */
export function groupRatings(ratings: readonly Rating[]): {
  critics: ShownRating[];
  audience: ShownRating[];
} {
  const rank = (source: string) => {
    const index = RATING_ORDER.indexOf(source);
    return index < 0 ? RATING_ORDER.length : index;
  };
  const sorted = [...ratings].sort(
    (a, b) =>
      rank(a.source) - rank(b.source) || a.source.localeCompare(b.source),
  );
  const show = (rating: Rating): ShownRating => {
    const kind = RATING_KINDS[rating.source];
    const value = rating.value.toLocaleString('de-DE', {
      maximumFractionDigits: 2,
    });
    return {
      source: rating.source,
      label: kind?.label ?? rating.source,
      text: kind?.percent
        ? `${String(Math.round(rating.value))} %`
        : `${value} / ${String(rating.max)}`,
      ...(rating.votes !== undefined && { votes: rating.votes }),
      ...(rating.provider && { provider: rating.provider }),
    };
  };
  const critics = (r: Rating) => RATING_KINDS[r.source]?.critics === true;
  return {
    critics: sorted.filter(critics).map(show),
    audience: sorted.filter((r) => !critics(r)).map(show),
  };
}

export const FSK_STEPS = [0, 6, 12, 16, 18] as const;

const GENRES_DE: Record<string, string> = {
  action: 'Action',
  adventure: 'Abenteuer',
  animation: 'Animation',
  anime: 'Anime',
  biography: 'Biografie',
  children: 'Kinder',
  comedy: 'Komödie',
  crime: 'Krimi',
  documentary: 'Dokumentarfilm',
  drama: 'Drama',
  espionage: 'Spionage',
  family: 'Familie',
  fantasy: 'Fantasy',
  food: 'Essen',
  history: 'Historie',
  horror: 'Horror',
  legal: 'Justiz',
  medical: 'Medizin',
  music: 'Musik',
  musical: 'Musical',
  mystery: 'Mystery',
  nature: 'Natur',
  romance: 'Liebesfilm',
  'science-fiction': 'Science Fiction',
  'science fiction': 'Science Fiction',
  'sci-fi': 'Science Fiction',
  'sci-fi & fantasy': 'Sci-Fi & Fantasy',
  sports: 'Sport',
  sport: 'Sport',
  supernatural: 'Übernatürliches',
  thriller: 'Thriller',
  travel: 'Reisen',
  war: 'Kriegsfilm',
  western: 'Western',
  short: 'Kurzfilm',
  'slice of life': 'Alltag',
  mecha: 'Mecha',
  psychological: 'Psychologie',
  dokumentation: 'Dokumentarfilm',
};

export function translateGenre(name: string): string {
  return GENRES_DE[name.trim().toLowerCase()] ?? name.trim();
}
