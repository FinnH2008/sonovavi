/** Kleine Helfer, um Antworten unbekannter Form ohne Typzusicherungen zu lesen. */
export type Json = Record<string, unknown>;

export function obj(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** Auch ein einzelnes Element zählt als Liste, wie es XML liefert. */
export function many(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function list(value: unknown): Json[] {
  return many(value).map(obj);
}

export function str(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return undefined;
  return value.trim() || undefined;
}

export function num(value: unknown): number | undefined {
  const text = str(value);
  if (text === undefined) return undefined;
  const parsed = Number(text.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Dienste melden „unbekannt“ oft als 0. */
export function positive(value: unknown): number | undefined {
  const parsed = num(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

export function isoDate(value: unknown): string | undefined {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(str(value) ?? '');
  return match?.[0];
}

export function yearOf(date: string | undefined): number | undefined {
  return date ? positive(date.slice(0, 4)) : undefined;
}

export function minutesToMs(value: unknown): number | undefined {
  const minutes = positive(value);
  return minutes === undefined ? undefined : Math.round(minutes * 60_000);
}

export function strings(values: unknown[]): string[] {
  const found = values.map(str).filter((value) => value !== undefined);
  return [...new Set(found)];
}

export function uniqueBy<T>(values: T[], key: (value: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const value of values) {
    if (!seen.has(key(value))) seen.set(key(value), value);
  }
  return [...seen.values()];
}

/** Entfernt leere Angaben, damit „fehlt“ und „leer“ dasselbe bedeuten. */
export function compact<T extends object>(value: T): T {
  for (const [key, entry] of Object.entries(value)) {
    const empty =
      entry === undefined ||
      entry === '' ||
      (Array.isArray(entry) && entry.length === 0) ||
      (typeof entry === 'object' &&
        entry !== null &&
        Object.keys(entry).length === 0);
    if (empty) Reflect.deleteProperty(value, key);
  }
  return value;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function stripHtml(value: unknown): string | undefined {
  const text = str(value)
    ?.replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name: string) => {
      if (!name.startsWith('#')) return ENTITIES[name.toLowerCase()] ?? whole;
      const hex = name[1]?.toLowerCase() === 'x';
      const code = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || undefined;
}
