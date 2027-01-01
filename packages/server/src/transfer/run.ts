/**
 * Vorschau und Übernahme. Beides rechnet gleich; nur die Übernahme schreibt.
 * Ein neuerer Stand hier bleibt immer, und ein zweiter Lauf ändert nichts.
 */
import {
  ValidationError,
  WATCHED_RATIO,
  type TransferCounts,
  type TransferReport,
  type TransferRequest,
} from '@sonovavi/core';
import type { CatalogItem, UserDataRow, UserRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { PLAYLIST_LIMITS } from '../playlists.js';
import { jellyfinData } from './jellyfin.js';
import { createMatcher } from './match.js';
import { plexData } from './plex.js';
import {
  LIMITS,
  type SourceData,
  type SourceItem,
  type SourcePlaylist,
  type SourceState,
} from './source.js';

const MAX_UNMATCHED = 500;

/** Mehrere Fassungen oder Quellkonten: das Weiteste gewinnt. */
function combine(a: SourceState, b: SourceState): SourceState {
  const [older, newer] =
    (a.lastPlayedAt ?? 0) <= (b.lastPlayedAt ?? 0) ? [a, b] : [b, a];
  return {
    played: a.played || b.played,
    playCount: Math.max(a.playCount, b.playCount),
    positionMs: newer.positionMs,
    lastPlayedAt: newer.lastPlayedAt,
    rating: newer.rating ?? older.rating,
    favorite: a.favorite || b.favorite,
  };
}

const empty = (userId: string, itemId: string) => ({
  user_id: userId,
  item_id: itemId,
  position_ms: 0,
  played: 0,
  play_count: 0,
  last_played_at: null as number | null,
  favorite: 0,
  favorite_at: null as number | null,
  stars: null as number | null,
});

export function merge(
  local: UserDataRow | undefined,
  source: SourceState,
  userId: string,
  item: Pick<CatalogItem, 'id' | 'type' | 'duration_ms'>,
  now = Date.now(),
) {
  const before = local ?? empty(userId, item.id);
  const next = {
    user_id: userId,
    item_id: item.id,
    position_ms: before.position_ms,
    played: before.played,
    play_count: before.play_count,
    last_played_at: before.last_played_at,
    favorite: before.favorite,
    favorite_at: before.favorite_at,
    stars: before.stars,
  };
  let progressed = false;

  // Serien selbst haben keinen Sehstand, der ergibt sich aus den Folgen.
  if (item.type !== 'series') {
    const duration = item.duration_ms ?? 0;
    let position = Math.max(0, Math.round(source.positionMs));
    let played = source.played;
    if (duration > 0 && position >= duration * WATCHED_RATIO) {
      played = true;
      position = 0;
    }
    const at = source.lastPlayedAt && Math.min(source.lastPlayedAt, now);
    const untouched =
      !before.played &&
      !before.position_ms &&
      !before.play_count &&
      before.last_played_at === null;
    // Ohne Zeitpunkt zählt ein fremder Stand nur, wo hier noch nichts ist.
    const newer =
      untouched || (at !== undefined && at > (before.last_played_at ?? 0));
    if (newer && (played || position > 0)) {
      next.played = before.played || played ? 1 : 0;
      next.position_ms = position;
      next.last_played_at = at ?? before.last_played_at;
      progressed = true;
    }
    if (next.played && played) {
      next.play_count = Math.max(before.play_count, source.playCount, 1);
    }
  }
  if (source.favorite && !before.favorite) {
    next.favorite = 1;
    next.favorite_at = now;
  }
  if (
    before.stars === null &&
    source.rating !== undefined &&
    source.rating > 0
  ) {
    next.stars = Math.min(5, Math.max(0.5, Math.round(source.rating) / 2));
  }

  const changed = (
    [
      'position_ms',
      'played',
      'play_count',
      'last_played_at',
      'favorite',
      'stars',
    ] as const
  ).some((key) => next[key] !== before[key]);
  return {
    next,
    changed,
    progressed,
    watched: next.played === 1 && before.played !== 1,
    resume: next.position_ms > 0 && next.position_ms !== before.position_ms,
    rated: next.stars !== before.stars,
    favorited: next.favorite !== before.favorite,
  };
}

const hasState = (state: SourceState) =>
  state.played ||
  state.positionMs > 0 ||
  state.favorite ||
  (state.rating ?? 0) > 0;

function label(item: SourceItem): string {
  const year = item.year ? ` (${String(item.year)})` : '';
  if (item.kind !== 'episode') return `${item.title}${year}`;
  const number = `S${String(item.season ?? '?')}E${String(item.episode ?? '?')}`;
  return `${item.seriesTitle ?? '?'} ${number}: ${item.title}`;
}

export async function fetchSource(
  input: TransferRequest,
  sourceIds: readonly string[],
  signal = AbortSignal.timeout(LIMITS.runMs),
): Promise<SourceData> {
  const load = input.kind === 'plex' ? plexData : jellyfinData;
  return load(input.url, input.token, sourceIds, input, signal);
}

export async function runTransfer(
  ctx: AppContext,
  input: TransferRequest,
  apply: boolean,
): Promise<TransferReport> {
  const targets = new Map<string, { user: UserRow; sources: string[] }>();
  for (const { sourceId, userId } of input.mapping) {
    const user = ctx.store.users.get(userId);
    if (!user) throw new ValidationError('Dieses Konto gibt es nicht.');
    const target = targets.get(userId) ?? { user, sources: [] };
    target.sources.push(sourceId);
    targets.set(userId, target);
  }
  const data = await fetchSource(input, [
    ...new Set(input.mapping.map((entry) => entry.sourceId)),
  ]);

  const { items, watching, playlists } = ctx.store;
  const unmatched = new Set<string>();
  const warnings = [...data.warnings];
  const changedUsers: string[] = [];

  // Lesen und Schreiben in einem Zug: Dazwischen kommt kein neuer Stand.
  const accounts = ctx.store.transaction(() => {
    const match = createMatcher(items.catalog(), data.items);
    const found = new Map<string, CatalogItem[]>();
    const matched = (key: string): CatalogItem[] => {
      let result = found.get(key);
      if (!result) {
        const source = data.items.get(key);
        result = source ? match(source) : [];
        found.set(key, result);
        if (source && !result.length) unmatched.add(label(source));
      }
      return result;
    };

    return [...targets.values()].map(({ user, sources }): TransferCounts => {
      const states = new Map<
        string,
        { item: CatalogItem; state: SourceState }
      >();
      const lists: SourcePlaylist[] = [];
      for (const sourceId of sources) {
        const account = data.accounts.get(sourceId);
        for (const [key, state] of account?.states ?? []) {
          if (!hasState(state)) continue;
          for (const item of matched(key)) {
            const other = states.get(item.id);
            states.set(item.id, {
              item,
              state: other ? combine(other.state, state) : state,
            });
          }
        }
        lists.push(...(account?.playlists ?? []));
      }

      const counts: TransferCounts = {
        userId: user.id,
        userName: user.name,
        watched: 0,
        resume: 0,
        ratings: 0,
        favorites: 0,
        changed: 0,
        unchanged: 0,
        playlists: 0,
        playlistEntries: 0,
      };
      for (const { item, state } of states.values()) {
        const result = merge(
          watching.get(user.id, item.id),
          state,
          user.id,
          item,
        );
        if (!result.changed) {
          counts.unchanged += 1;
          continue;
        }
        counts.changed += 1;
        counts.watched += Number(result.watched);
        counts.resume += Number(result.resume);
        counts.ratings += Number(result.rated);
        counts.favorites += Number(result.favorited);
        if (apply) {
          watching.putState(result.next);
          if (result.progressed) watching.unhide(user.id, item.id);
        }
      }

      // Gleichnamige Listen werden ergänzt statt verdoppelt.
      const named = new Map<string, string[]>();
      for (const source of lists) {
        const ids = source.keys.flatMap((key) => {
          const item = matched(key).find((entry) => entry.type !== 'series');
          return item ? [item.id] : [];
        });
        const name = source.name.trim().slice(0, PLAYLIST_LIMITS.name);
        const other = named.get(name) ?? [];
        named.set(name, [...other, ...ids.filter((id) => !other.includes(id))]);
      }
      const existing = new Map(
        playlists.list(user.id).map((row) => [row.name, row.id]),
      );
      let total = existing.size;
      for (const [name, ids] of named) {
        const id = existing.get(name);
        const entries = id ? playlists.entries(id) : [];
        const have = new Set(entries.map((entry) => entry.item_id));
        const missing = (
          id ? ids.filter((item) => !have.has(item)) : ids
        ).slice(0, PLAYLIST_LIMITS.entries - entries.length);
        if (!name || !missing.length) continue;
        if (!id && total >= PLAYLIST_LIMITS.lists) {
          warnings.push(`Für ${user.name} sind keine weiteren Listen frei.`);
          break;
        }
        if (!id) total += 1;
        counts.playlists += 1;
        counts.playlistEntries += missing.length;
        if (apply) {
          playlists.add(id ?? playlists.create(user.id, name).id, missing);
        }
      }
      if (counts.changed) changedUsers.push(user.id);
      return counts;
    });
  });

  if (apply) {
    for (const userId of changedUsers) {
      ctx.events.emit({ type: 'userdata', userId, itemIds: [] });
    }
  }
  return {
    applied: apply,
    accounts,
    unmatchedTotal: unmatched.size,
    unmatched: [...unmatched]
      .sort((a, b) => a.localeCompare(b, 'de'))
      .slice(0, MAX_UNMATCHED),
    warnings,
  };
}
