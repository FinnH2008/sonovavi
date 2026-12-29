import { createHash, randomBytes } from 'node:crypto';

/** 32 Hexziffern: dasselbe Format, das Jellyfin-Clients für Kennungen erwarten. */
export function newId(): string {
  return randomBytes(16).toString('hex');
}

/** Feste Kennung aus einem Namen, etwa für Genres und Studios. */
export function stableId(...parts: string[]): string {
  return createHash('md5').update(parts.join('\u0000')).digest('hex');
}

const HEX32 = /^[0-9a-f]{32}$/;

/** Clients schicken Kennungen mal mit, mal ohne Bindestriche. */
export function normalizeId(value: string): string {
  return value.replaceAll('-', '').toLowerCase();
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && HEX32.test(normalizeId(value));
}
