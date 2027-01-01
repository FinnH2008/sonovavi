import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lookSimilarity, type HomeData, type Shelf } from '@sonovavi/core';
import type {
  HomeRowSetting,
  ItemQuery,
  ListedItem,
  Viewer,
} from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { toCards } from './cards.js';
import { parse } from './http.js';

const ROW = 20;
const SHORT_MS = 25 * 60_000;
const YEAR_MS = 365 * 86_400_000;

/** Gleiche Reihenfolge über den ganzen Tag, am nächsten eine andere. */
export function dailyShuffle<T extends { id: string }>(
  items: readonly T[],
  seed: string,
): T[] {
  const day = new Date().toLocaleDateString('sv');
  const rank = (id: string) =>
    createHash('md5').update(`${day}|${seed}|${id}`).digest('hex');
  return [...items].sort((a, b) => rank(a.id).localeCompare(rank(b.id)));
}

/** Gespeicherte Reihenfolge zuerst; Unbekanntes folgt in der üblichen. */
export function orderRows<T extends { id: string }>(
  rows: readonly T[],
  stored: readonly HomeRowSetting[],
): T[] {
  const at = new Map(stored.map((row, index) => [row.id, index]));
  const rank = (row: T) => at.get(row.id) ?? stored.length;
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/**
 * Reihen, die gerade nicht dabei sind (etwa ein anderes Genre), behalten ihren
 * Platz hinter der bisherigen Vorgängerin.
 */
export function mergeRows(
  stored: readonly HomeRowSetting[],
  sent: readonly HomeRowSetting[],
): HomeRowSetting[] {
  const merged = [...sent];
  let after = 0;
  for (const row of stored) {
    const index = merged.findIndex((entry) => entry.id === row.id);
    if (index >= 0) after = index + 1;
    else merged.splice(after++, 0, row);
  }
  return merged;
}

/** Angefangenes und nächste Folgen, nach letzter Nutzung gemischt. */
export function continueWatching(
  ctx: AppContext,
  viewer: Viewer,
): ListedItem[] {
  const { watching, items } = ctx.store;
  const resume = items.getMany(watching.resumeIds(viewer.userId, ROW), viewer);
  const busy = new Set(resume.flatMap((item) => item.series_id ?? []));
  const next = watching.nextUp(viewer.userId, ROW);
  const at = new Map(next.map((row) => [row.id, row.last_played_at]));
  const upcoming = items
    .getMany(
      next.map((row) => row.id),
      viewer,
    )
    .filter((item) => !item.series_id || !busy.has(item.series_id));
  const time = (item: ListedItem) =>
    at.get(item.id) ?? item.last_played_at ?? 0;
  return [...resume, ...upcoming]
    .filter(
      (item, index, all) => all.findIndex((o) => o.id === item.id) === index,
    )
    .sort((a, b) => time(b) - time(a))
    .slice(0, ROW);
}

function hero(
  ctx: AppContext,
  viewer: Viewer,
  resume: readonly ListedItem[],
  lists: {
    fresh: ListedItem[];
    watchlist: ListedItem[];
    acclaimed: ListedItem[];
  },
): ListedItem[] {
  const pools = [
    resume.slice(0, 2),
    dailyShuffle(lists.fresh.slice(0, 10), `new${viewer.userId}`).slice(0, 3),
    dailyShuffle(lists.watchlist, `list${viewer.userId}`).slice(0, 2),
    dailyShuffle(lists.acclaimed, `top${viewer.userId}`).slice(0, 4),
    lists.fresh.slice(0, ROW),
  ];
  const picked = new Map<string, ListedItem>();
  for (const item of pools.flat()) {
    // Folge und Serie derselben Sache sollen nicht nebeneinander stehen.
    picked.set(
      item.series_id ?? item.id,
      picked.get(item.series_id ?? item.id) ?? item,
    );
  }
  const candidates = [...picked.values()];
  const images = ctx.store.items.imagesFor(
    candidates.flatMap((item) => [item.id, item.series_id ?? item.id]),
  );
  const hasBackdrop = (item: ListedItem) =>
    [item.id, item.series_id ?? item.id].some((id) =>
      images.get(id)?.some((image) => image.kind === 'backdrop'),
    );
  return [
    ...candidates.filter(hasBackdrop),
    ...candidates.filter((item) => !hasBackdrop(item)),
  ].slice(0, 7);
}

function becauseYouWatched(
  ctx: AppContext,
  viewer: Viewer,
): { title: string; items: ListedItem[] } | undefined {
  const { items, files } = ctx.store;
  const last = items.list(
    {
      types: ['movie', 'video'],
      played: true,
      sort: [{ key: 'played', desc: true }],
      limit: 1,
    },
    viewer,
  )[0];
  if (!last) return undefined;
  const vectors = files.allVectors();
  const own = vectors.find((entry) => entry.item_id === last.id);
  const scores = new Map<string, number>();
  if (own) {
    const look = JSON.parse(own.vector) as number[];
    for (const entry of vectors) {
      scores.set(
        entry.item_id,
        lookSimilarity(look, JSON.parse(entry.vector) as number[]),
      );
    }
  }
  items.similarIds(last.id, 60).forEach((id, index) => {
    scores.set(id, (scores.get(id) ?? 0) + 1 - index / 120);
  });
  scores.delete(last.id);
  const ids = [...scores]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([id]) => id);
  const found = items
    .getMany(ids, viewer)
    .filter((item) => !item.played)
    .slice(0, ROW);
  return { title: `Weil du „${last.title}“ gesehen hast`, items: found };
}

/** Die zwei Genres, die zum Verlauf passen, sonst die größten. */
function tasteGenres(
  ctx: AppContext,
  viewer: Viewer,
): { id: string; name: string }[] {
  const { items } = ctx.store;
  const recent = items.list(
    { played: true, sort: [{ key: 'played', desc: true }], limit: 40 },
    viewer,
  );
  const tags = items.tagsFor(recent.map((item) => item.series_id ?? item.id));
  const counts = new Map<string, { id: string; name: string; count: number }>();
  for (const tag of [...tags.values()].flat()) {
    if (tag.kind !== 'genre') continue;
    const entry = counts.get(tag.id) ?? { ...tag, count: 0 };
    entry.count += 1;
    counts.set(tag.id, entry);
  }
  const liked = [...counts.values()].sort((a, b) => b.count - a.count);
  const common = items.listTags(['genre'], viewer);
  return [...liked, ...common]
    .filter((g, index, all) => all.findIndex((o) => o.id === g.id) === index)
    .slice(0, 2);
}

export function buildHome(ctx: AppContext, viewer: Viewer): HomeData {
  const { items, libraries } = ctx.store;
  const list = (query: ItemQuery) =>
    items.list({ limit: ROW, ...query }, viewer);
  const resume = continueWatching(ctx, viewer);
  const fresh = list({
    types: ['movie', 'series'],
    sort: [{ key: 'added', desc: true }],
  });
  const watchlist = list({
    types: ['movie', 'series', 'video', 'episode'],
    favorite: true,
  });
  const acclaimed = list({
    types: ['movie', 'series'],
    played: false,
    minScore: 7,
    sort: [{ key: 'score', desc: true }],
    limit: 40,
  });

  const layout = ctx.store.home.rows(viewer.userId);
  const hidden = new Set(layout.flatMap((row) => (row.hidden ? row.id : [])));
  const rows: { id: string; title: string; shelf?: Shelf }[] = [];
  const add = (
    id: string,
    title: string,
    found: ListedItem[],
    extra: Partial<Pick<Shelf, 'shape' | 'href'>> = {},
    minimum = 3,
  ) => {
    rows.push({
      id,
      title,
      ...(found.length >= minimum && {
        shelf: {
          id,
          title,
          shape: 'poster',
          ...extra,
          items: hidden.has(id) ? [] : toCards(ctx, found),
        },
      }),
    });
  };
  // Entdeckungsreihen sollen sich nicht gegenseitig wiederholen.
  const shown = new Set<string>();
  const unseen = (id: string, found: ListedItem[]) => {
    const result = found.filter((item) => !shown.has(item.id)).slice(0, ROW);
    // Ausgeblendetes nimmt den anderen Reihen nichts weg.
    if (!hidden.has(id)) for (const item of result) shown.add(item.id);
    return result;
  };

  add('continue', 'Weiterschauen', resume, { shape: 'wide' }, 1);
  add('new', 'Neu in deiner Mediathek', fresh);
  const visible = libraries
    .list()
    .filter(
      (l) => l.kind !== 'photos' && (viewer.libraryIds?.includes(l.id) ?? true),
    );
  if (visible.length > 1) {
    for (const library of visible) {
      const type =
        library.kind === 'shows'
          ? 'series'
          : library.kind === 'videos'
            ? 'video'
            : 'movie';
      add(
        `library-${library.id}`,
        `Zuletzt dazugekommen: ${library.name}`,
        list({
          libraryId: library.id,
          types: [type],
          sort: [{ key: 'added', desc: true }],
        }),
        { shape: library.kind === 'videos' ? 'wide' : 'poster' },
      );
    }
  }
  add('watchlist', 'Deine Merkliste', watchlist);
  const because = becauseYouWatched(ctx, viewer);
  add(
    'because',
    because?.title ?? 'Weil du etwas gesehen hast',
    unseen('because', because?.items ?? []),
  );
  add(
    'almost-done',
    'Kurz vor Schluss',
    resume.filter(
      (item) =>
        item.position_ms > 0 &&
        item.runtime_ms !== null &&
        item.runtime_ms - item.position_ms <= SHORT_MS,
    ),
    { shape: 'wide' },
  );
  const short = list({
    types: ['movie'],
    maxRuntimeMs: 90 * 60_000,
    played: false,
    limit: 200,
  });
  add(
    'short',
    'Unter 90 Minuten',
    unseen('short', dailyShuffle(short, 'short')),
  );
  for (const genre of tasteGenres(ctx, viewer)) {
    const found = list({
      types: ['movie', 'series'],
      genreIds: [genre.id],
      played: false,
      limit: 200,
    });
    add(
      `genre-${genre.id}`,
      genre.name,
      unseen(`genre-${genre.id}`, dailyShuffle(found, genre.id)),
      { href: `/filme?genre=${genre.id}` },
    );
  }
  const before = Date.now() - YEAR_MS;
  const old = list({
    types: ['movie'],
    played: true,
    sort: [{ key: 'played' }],
    limit: 200,
  }).filter(
    (item) =>
      (item.last_played_at ?? Date.now()) < before &&
      Math.max((item.stars ?? 0) * 2, item.score ?? 0) >= 7,
  );
  add('long-ago', 'Lange nicht gesehen', unseen('long-ago', old));

  return {
    hero: toCards(
      ctx,
      hero(ctx, viewer, resume, { fresh, watchlist, acclaimed }),
    ),
    shelves: orderRows(rows, layout).flatMap((row) =>
      row.shelf && !hidden.has(row.id) ? row.shelf : [],
    ),
    rows: orderRows(rows, layout).map((row) => ({
      id: row.id,
      title: row.title,
      hidden: hidden.has(row.id),
      empty: !row.shelf,
    })),
  };
}

const layoutSchema = z.object({
  rows: z
    .array(z.object({ id: z.string().min(1).max(80), hidden: z.boolean() }))
    .max(200)
    .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length),
});

export function homeRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/home', (request) =>
    buildHome(ctx, ctx.auth.requireUser(request).viewer),
  );

  app.put('/api/home/layout', (request) => {
    const { user } = ctx.auth.requireUser(request);
    const { rows } = parse(layoutSchema, request.body);
    ctx.store.home.save(
      user.id,
      mergeRows(ctx.store.home.rows(user.id), rows).slice(0, 200),
    );
    ctx.events.emit({ type: 'userdata', userId: user.id, itemIds: [] });
    return { ok: true };
  });

  app.delete('/api/home/layout', (request) => {
    const { user } = ctx.auth.requireUser(request);
    ctx.store.home.save(user.id, []);
    ctx.events.emit({ type: 'userdata', userId: user.id, itemIds: [] });
    return { ok: true };
  });
}
