/**
 * Warteschlange für „Alle abspielen“ und „Zufällig“. Sie lebt nur im Browser
 * und übersteht ein Neuladen (sessionStorage). Wo man steht, sagt die Adresse
 * (`?liste=3`); so stimmt es auch nach Zurück und Neuladen, und derselbe Titel
 * darf zweimal in einer Liste stehen.
 */
import type { CardItem, Page } from '@sonovavi/core/browser';
import { api } from './api.js';
import { navigate } from './router.js';

/** Nur, was der Abspieler über die Nachbarn zeigen muss; der Speicher ist klein. */
export type QueueItem = Pick<
  CardItem,
  | 'id'
  | 'type'
  | 'title'
  | 'seriesTitle'
  | 'seasonNumber'
  | 'number'
  | 'numberEnd'
  | 'images'
>;

export interface Queue {
  name: string;
  items: QueueItem[];
}

const KEY = 'sonovavi.schlange';
/** Falls der Browser das Speichern verweigert, gilt sie bis zum Neuladen. */
let current: Queue | undefined;

const slim = (item: CardItem): QueueItem => ({
  id: item.id,
  type: item.type,
  title: item.title,
  images: item.images,
  ...(item.seriesTitle !== undefined && { seriesTitle: item.seriesTitle }),
  ...(item.seasonNumber !== undefined && { seasonNumber: item.seasonNumber }),
  ...(item.number !== undefined && { number: item.number }),
  ...(item.numberEnd !== undefined && { numberEnd: item.numberEnd }),
});

function readQueue(): Queue | undefined {
  if (current) return current;
  try {
    const stored = sessionStorage.getItem(KEY);
    if (stored) current = JSON.parse(stored) as Queue;
  } catch {
    // Gesperrter oder kaputter Speicher: dann eben ohne Schlange.
  }
  return current;
}

/** Die Schlange, wenn an der genannten Stelle wirklich dieser Titel steht. */
export function queueAt(
  position: string | null,
  itemId: string,
): (Queue & { index: number }) | undefined {
  if (position === null) return undefined;
  const queue = readQueue();
  const index = Number(position);
  return queue?.items[index]?.id === itemId ? { ...queue, index } : undefined;
}

export function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

export function startQueue(
  name: string,
  items: readonly CardItem[],
  { shuffle = false, from = 0 } = {},
): void {
  const ordered = (shuffle ? shuffled(items) : items).map(slim);
  const first = ordered[from];
  if (!first) return;
  current = { name, items: ordered };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Voll oder gesperrt: `current` reicht, solange nicht neu geladen wird.
  }
  navigate(`/abspielen/${first.id}?liste=${String(from)}`);
}

/** Folgen einer Serie oder Staffel der Reihe nach, Specials nur, wenn es sonst nichts gibt. */
export async function episodesOf(id: string): Promise<CardItem[]> {
  const { items } = await api.get<Page<CardItem>>(`/items/${id}/episodes`);
  const ordered = [...items].sort(
    (a, b) =>
      (a.seasonNumber ?? 1) - (b.seasonNumber ?? 1) ||
      (a.number ?? 0) - (b.number ?? 0),
  );
  const regular = ordered.filter((item) => item.seasonNumber !== 0);
  return regular.length ? regular : ordered;
}

/** Aus Serien und Staffeln in einer Sammlung werden ihre Folgen. */
export async function playable(
  items: readonly CardItem[],
): Promise<CardItem[]> {
  const parts = await Promise.all(
    items.map((item) =>
      item.type === 'series' || item.type === 'season'
        ? episodesOf(item.id)
        : [item],
    ),
  );
  return parts.flat();
}
