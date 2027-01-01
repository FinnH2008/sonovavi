/** Was in den Meldungen steht: Namen und Nummern, nie Pfade oder Adressen. */
import type { Store } from '@sonovavi/db';
import type { NowPlayingEntry } from '../context.js';

/** Mehr Titel nennt eine Meldung nicht, `total` zählt alle. */
export const LISTED = 50;

export function itemData(store: Store, id: string) {
  const item = store.items.get(id);
  if (!item) return undefined;
  const series = item.series_id ? store.items.get(item.series_id) : undefined;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    ...(item.year !== null && { year: item.year }),
    ...(series && { seriesId: series.id, seriesTitle: series.title }),
    ...(item.type === 'episode' && {
      season: item.season_number,
      episode: item.number,
    }),
  };
}

export function addedData(store: Store, ids: readonly string[]) {
  return {
    total: ids.length,
    items: ids.slice(0, LISTED).flatMap((id) => itemData(store, id) ?? []),
  };
}

export function playbackData(store: Store, entry: NowPlayingEntry) {
  const { user, session } = entry.identity;
  return {
    user: { id: user.id, name: user.name },
    item: itemData(store, entry.item.id),
    client: session.client,
    device: session.device_name,
    positionMs: Math.round(entry.positionMs),
    durationMs: entry.file.durationMs,
    method: entry.method,
  };
}
