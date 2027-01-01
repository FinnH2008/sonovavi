/** Fassungen zusammenlegen und abtrennen; beides übersteht neues Einlesen. */
import path from 'node:path';
import {
  newId,
  NotFoundError,
  parseMovieName,
  ValidationError,
} from '@sonovavi/core';
import type { ItemRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { rankVersions } from '../scan/probe.js';

const MERGEABLE = new Set(['movie', 'video', 'episode']);

function itemOf(ctx: AppContext, id: string): ItemRow {
  const item = ctx.store.items.get(id);
  if (!item) throw new NotFoundError();
  return item;
}

export function merge(
  ctx: AppContext,
  itemIds: readonly string[],
  into: string,
): string[] {
  const target = itemOf(ctx, into);
  const others = [...new Set(itemIds)]
    .filter((id) => id !== into)
    .map((id) => itemOf(ctx, id));
  if (!others.length) {
    throw new ValidationError('Zum Zusammenlegen braucht es zwei Titel.');
  }
  const fits = (item: ItemRow) =>
    item.type === target.type && item.library_id === target.library_id;
  if (!MERGEABLE.has(target.type) || !others.every(fits)) {
    throw new ValidationError(
      'Zusammenlegen geht nur bei gleicher Art in derselben Bibliothek.',
    );
  }
  ctx.store.transaction(() => {
    for (const id of ctx.store.media.fileIds(into)) ctx.store.media.pin(id);
    for (const other of others) ctx.store.media.merge(other.id, into);
    rankVersions(ctx.store, into);
    ctx.store.items.pruneEmpty();
  });
  return others.map((item) => item.id);
}

export function split(ctx: AppContext, fileId: string): string {
  const file = ctx.store.files.get(fileId);
  if (!file) throw new NotFoundError('Diese Datei gibt es nicht.');
  const item = itemOf(ctx, file.itemId);
  if (!MERGEABLE.has(item.type)) {
    throw new ValidationError('Davon lässt sich nichts abtrennen.');
  }
  if (ctx.store.media.fileIds(item.id).length < 2) {
    throw new ValidationError('Der Titel hat nur diese eine Datei.');
  }
  const stem = path.basename(file.path, path.extname(file.path));
  // Ein falsch zugeordneter Film heißt wieder wie seine Datei.
  const parsed = item.type === 'movie' ? parseMovieName(stem) : undefined;
  return ctx.store.transaction(() => {
    const created = ctx.store.items.create({
      type: item.type,
      library_id: item.library_id,
      // Kein Scan erzeugt diesen Schlüssel, der Eintrag bleibt für sich.
      scan_key: `split:${newId()}`,
      title: parsed?.title ?? item.title,
      year: parsed ? (parsed.year ?? null) : item.year,
      parent_id: item.parent_id,
      series_id: item.series_id,
      number: item.number,
      number_end: item.number_end,
      season_number: item.season_number,
      premiere_date: parsed ? null : item.premiere_date,
      match_state: item.type === 'episode' ? 'none' : 'pending',
    });
    ctx.store.media.assign(file.id, created.id);
    rankVersions(ctx.store, item.id);
    rankVersions(ctx.store, created.id);
    return created.id;
  });
}
