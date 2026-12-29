import type { ItemDetail } from '@sonovavi/core/browser';

export const TEXT_FIELDS = [
  'title',
  'sortTitle',
  'originalTitle',
  'tagline',
  'overview',
  'year',
  'premiereDate',
  'endDate',
  'ratingLabel',
  'score',
  'trailerUrl',
  'number',
  'seasonNumber',
  'genres',
  'studios',
] as const;
export type Field = (typeof TEXT_FIELDS)[number];

/** Alles als Text wie im Formular, dazu je Feld das Schloss. */
export type Angaben = Record<Field, string> & Record<`lock:${Field}`, boolean>;

export function fromItem(item: ItemDetail): Angaben {
  const text: Record<Field, string> = {
    title: item.title,
    sortTitle: item.sortTitle ?? '',
    originalTitle: item.originalTitle ?? '',
    tagline: item.tagline ?? '',
    overview: item.overview ?? '',
    year: item.year?.toString() ?? '',
    premiereDate: item.premiereDate?.slice(0, 10) ?? '',
    endDate: item.endDate?.slice(0, 10) ?? '',
    ratingLabel: item.ratingLabel ?? '',
    score: item.score?.toLocaleString('de-DE') ?? '',
    trailerUrl: item.trailerUrl ?? '',
    number: item.number?.toString() ?? '',
    seasonNumber: item.seasonNumber?.toString() ?? '',
    genres: item.genres.join(', '),
    studios: item.studios.join(', '),
  };
  const locks = Object.fromEntries(
    TEXT_FIELDS.map((field) => [`lock:${field}`, item.locked.includes(field)]),
  ) as Record<`lock:${Field}`, boolean>;
  return { ...text, ...locks };
}

const list = (value: string) => [
  ...new Set(
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  ),
];
const whole = (value: string) => (value.trim() ? Number(value) : null);

export function errorsOf(value: Angaben): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  const range = (field: Field, min: number, max: number, message: string) => {
    const text = value[field].trim().replace(',', '.');
    const number = Number(text);
    if (text && !(number >= min && number <= max)) errors[field] = message;
  };
  if (!value.title.trim()) errors.title = 'Ohne Titel geht es nicht.';
  range('year', 1870, 2200, 'Eine Jahreszahl wie 1999.');
  range('score', 0, 10, 'Eine Zahl von 0 bis 10.');
  range('number', 0, 100_000, 'Eine ganze Zahl.');
  range('seasonNumber', 0, 100_000, 'Eine ganze Zahl.');
  for (const field of ['year', 'number', 'seasonNumber'] as const) {
    if (value[field] && !/^\d+$/.test(value[field].trim()))
      errors[field] = 'Nur Ziffern.';
  }
  if (value.trailerUrl && !/^https?:\/\/\S+$/.test(value.trailerUrl.trim()))
    errors.trailerUrl = 'Eine Adresse, die mit https:// beginnt.';
  return errors;
}

/**
 * Anfragekörper für PUT /api/items/:id: nur Geändertes, und die Schlösser
 * vollständig, damit der Server nicht selbst rät.
 */
export function toRequest(
  item: ItemDetail,
  value: Angaben,
  changes: Partial<Angaben>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of TEXT_FIELDS) {
    if (changes[field] === undefined) continue;
    const text = value[field].trim();
    if (field === 'genres' || field === 'studios') body[field] = list(text);
    else if (field === 'year' || field === 'number') body[field] = whole(text);
    else if (field === 'seasonNumber') body[field] = whole(text);
    else if (field === 'score')
      body[field] = text ? Number(text.replace(',', '.')) : null;
    else if (field === 'title') body[field] = text;
    else body[field] = text || null;
  }
  // Ohne diese Angabe leitet der Server die Sortierung neu aus dem Titel ab.
  if (body.title !== undefined && value['lock:sortTitle'] && value.sortTitle)
    body.sortTitle = value.sortTitle.trim();
  // Ein geleertes Sortierfeld heißt: wieder aus dem Titel ableiten.
  if (changes.sortTitle !== undefined && !value.sortTitle.trim()) {
    body.title = value.title.trim();
    delete body.sortTitle;
  }
  const locked = new Set(item.locked);
  for (const field of TEXT_FIELDS) {
    if (value[`lock:${field}`]) locked.add(field);
    else locked.delete(field);
  }
  return { ...body, locked: [...locked] };
}
