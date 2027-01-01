/** Liest Stände aus einem laufenden Jellyfin-Server mit einem API-Schlüssel. */
import type { TransferUser } from '@sonovavi/core';
import {
  createGet,
  LIMITS,
  list,
  num,
  pages,
  record,
  text,
  type FetchOptions,
  type Get,
  type Json,
  type SourceAccount,
  type SourceData,
  type SourceItem,
} from './source.js';

const NAME = 'Jellyfin';
/** Jellyfin misst in Schritten von 100 Nanosekunden. */
const TICKS_PER_MS = 10_000;

const connect = (url: string, token: string, signal: AbortSignal): Get =>
  createGet(
    NAME,
    url,
    { authorization: `MediaBrowser Token="${token}"` },
    signal,
  );

export async function jellyfinUsers(
  url: string,
  token: string,
  signal: AbortSignal,
): Promise<TransferUser[]> {
  const users = await connect(url, token, signal)('/Users');
  return list(users).flatMap((user) => {
    const id = text(user.Id);
    return id ? [{ id, name: text(user.Name) ?? id }] : [];
  });
}

const items = (get: Get, path: string, query: Record<string, string>) =>
  pages(NAME, async (start) => {
    const body = record(
      await get(path, { ...query, startIndex: start, limit: LIMITS.page }),
    );
    return { entries: list(body.Items), total: num(body.TotalRecordCount) };
  });

function toItem(entry: Json): SourceItem | undefined {
  const kind =
    entry.Type === 'Series'
      ? 'series'
      : entry.Type === 'Episode'
        ? 'episode'
        : entry.Type === 'Movie' || entry.Type === 'Video'
          ? 'movie'
          : undefined;
  if (!kind) return undefined;
  const ids = Object.fromEntries(
    Object.entries(record(entry.ProviderIds)).flatMap(([key, value]) => {
      const provider = key.toLowerCase();
      const id = text(value);
      return id && ['imdb', 'tmdb', 'tvdb'].includes(provider)
        ? [[provider, id]]
        : [];
    }),
  );
  return {
    kind,
    title: text(entry.Name) ?? '',
    originalTitle: text(entry.OriginalTitle),
    year: num(entry.ProductionYear),
    ids,
    ...(kind === 'episode' && {
      seriesKey: text(entry.SeriesId),
      seriesTitle: text(entry.SeriesName),
      season: num(entry.ParentIndexNumber),
      episode: num(entry.IndexNumber),
    }),
  };
}

export async function jellyfinData(
  url: string,
  token: string,
  userIds: readonly string[],
  options: FetchOptions,
  signal: AbortSignal,
): Promise<SourceData> {
  const get = connect(url, token, signal);
  const data: SourceData = {
    items: new Map(),
    accounts: new Map(),
    warnings: [],
  };
  const register = (entry: Json): string | undefined => {
    const key = text(entry.Id);
    const item = key ? toItem(entry) : undefined;
    if (!key || !item) return undefined;
    data.items.set(key, item);
    return key;
  };

  for (const userId of userIds) {
    const account: SourceAccount = { states: new Map(), playlists: [] };
    data.accounts.set(userId, account);
    const all = await items(get, '/Items', {
      userId,
      recursive: 'true',
      includeItemTypes: 'Movie,Video,Series,Episode',
      fields: 'ProviderIds,OriginalTitle',
      enableUserData: 'true',
      enableImages: 'false',
      // Ohne feste Folge könnten Seiten sich überlappen.
      sortBy: 'SortName,DateCreated',
    });
    for (const entry of all) {
      const key = register(entry);
      if (!key) continue;
      const user = record(entry.UserData);
      const date = Date.parse(text(user.LastPlayedDate) ?? '');
      const likes = typeof user.Likes === 'boolean' ? user.Likes : undefined;
      account.states.set(key, {
        played: user.Played === true,
        playCount: num(user.PlayCount) ?? 0,
        positionMs: Math.round(
          (num(user.PlaybackPositionTicks) ?? 0) / TICKS_PER_MS,
        ),
        lastPlayedAt: date > 0 ? date : undefined,
        // Nur Daumen: hier wie in unserer Jellyfin-Schnittstelle 5 oder 1 Stern.
        rating:
          num(user.Rating) ??
          (likes === undefined ? undefined : likes ? 10 : 2),
        favorite: user.IsFavorite === true,
      });
    }

    if (!options.playlists) continue;
    const playlists = await items(get, '/Items', {
      userId,
      recursive: 'true',
      includeItemTypes: 'Playlist',
    });
    for (const playlist of playlists) {
      const id = text(playlist.Id);
      const name = text(playlist.Name);
      if (!id || !name) continue;
      const entries = await items(
        get,
        `/Playlists/${encodeURIComponent(id)}/Items`,
        { userId, fields: 'ProviderIds,OriginalTitle' },
      );
      const keys = entries.flatMap((entry) => register(entry) ?? []);
      if (keys.length) account.playlists.push({ name, keys });
    }
  }
  return data;
}
