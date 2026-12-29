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
