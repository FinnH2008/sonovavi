/**
 * Liest Stände aus einem laufenden Plex-Server. Stellen, Wertungen und
 * Wiedergabelisten gibt Plex nur für das Konto des Tokens heraus; von den
 * anderen Konten kennt der Server den Verlauf, daraus wird „Gesehen“.
 */
import type { TransferUser } from '@sonovavi/core';
import {
  createGet,
  LIMITS,
  list,
  num,
  pages,
  record,
  SourceError,
  text,
  type FetchOptions,
  type Get,
  type Ids,
  type Json,
  type SourceAccount,
  type SourceData,
  type SourceItem,
} from './source.js';

const NAME = 'Plex';
/** Das Konto, dem das Token gehört. */
export const PLEX_OWNER = 'token';
const DISCOVER = 'https://discover.provider.plex.tv';

const connect = (
  name: string,
  url: string,
  token: string,
  signal: AbortSignal,
): Get =>
  createGet(
    name,
    url,
    {
      'x-plex-token': token,
      'x-plex-client-identifier': 'sonovavi',
      'x-plex-product': 'Sonovavi',
    },
    signal,
  );

const container = (body: unknown): Json => record(record(body).MediaContainer);

/** Konten außer System (0) und Besitzer (1), der über das Token läuft. */
export async function plexUsers(
  url: string,
  token: string,
  signal: AbortSignal,
): Promise<TransferUser[]> {
  const get = connect(NAME, url, token, signal);
  // Prüft Adresse und Token.
  await get('/library/sections');
  const users: TransferUser[] = [{ id: PLEX_OWNER, name: 'Konto des Tokens' }];
  try {
    for (const account of list(container(await get('/accounts')).Account)) {
      const id = num(account.id);
      if (id === undefined || id <= 1) continue;
      users.push({
        id: String(id),
        name: text(account.name) ?? `Konto ${String(id)}`,
        historyOnly: true,
      });
    }
  } catch (error) {
    // Nur wer den Server verwaltet, darf die Konten sehen.
    const status = error instanceof SourceError ? error.upstreamStatus : 0;
    if (status !== 401 && status !== 403 && status !== 404) throw error;
  }
  return users;
}

const paged = (
  name: string,
  get: Get,
  path: string,
  query: Record<string, string | number> = {},
) =>
  pages(name, async (start) => {
    const body = container(
      await get(path, {
        ...query,
        'X-Plex-Container-Start': start,
        'X-Plex-Container-Size': LIMITS.page,
      }),
    );
    return { entries: list(body.Metadata), total: num(body.totalSize) };
  });

const AGENTS: Record<string, keyof Ids> = {
  imdb: 'imdb',
  tmdb: 'tmdb',
  tvdb: 'tvdb',
  'com.plexapp.agents.imdb': 'imdb',
  'com.plexapp.agents.themoviedb': 'tmdb',
  'com.plexapp.agents.thetvdb': 'tvdb',
};

/** Neue Agenten liefern `Guid`, alte nur `guid` mit dem Namen des Agenten. */
function idsOf(entry: Json): Ids {
  const ids: Ids = {};
  for (const guid of [...list(entry.Guid).map((g) => g.id), entry.guid]) {
    const [, agent, value] =
      /^([\w.]+):\/\/([^?]+)/.exec(text(guid) ?? '') ?? [];
    const provider = AGENTS[agent ?? ''];
    // „thetvdb://serie/staffel/folge“ ist keine eigene Kennung.
    if (provider && value && !value.includes('/')) ids[provider] ??= value;
  }
  return ids;
}

function toItem(entry: Json): SourceItem | undefined {
  const kind =
    entry.type === 'movie' || entry.type === 'clip'
      ? 'movie'
      : entry.type === 'show'
        ? 'series'
        : entry.type === 'episode'
          ? 'episode'
          : undefined;
  if (!kind) return undefined;
  return {
    kind,
    title: text(entry.title) ?? '',
    originalTitle: text(entry.originalTitle),
    year: num(entry.year),
    ids: idsOf(entry),
    ...(kind === 'episode' && {
      seriesKey: text(entry.grandparentRatingKey),
      seriesTitle: text(entry.grandparentTitle),
      season: num(entry.parentIndex),
      episode: num(entry.index),
    }),
  };
}

const millis = (seconds: unknown): number | undefined => {
  const value = num(seconds);
  return value ? value * 1000 : undefined;
};

export async function plexData(
  url: string,
  token: string,
  userIds: readonly string[],
  options: FetchOptions,
  signal: AbortSignal,
): Promise<SourceData> {
  const get = connect(NAME, url, token, signal);
  const data: SourceData = {
    items: new Map(),
    accounts: new Map(),
    warnings: [],
  };
  const owner: SourceAccount = { states: new Map(), playlists: [] };
  /** Was die Bibliothek nicht mehr hat, wird aus dem Eintrag selbst gebaut. */
  const register = (entry: Json): string | undefined => {
    const item = toItem(entry);
    if (!item) return undefined;
    const key =
      text(entry.ratingKey) ??
      `${item.kind}:${item.seriesTitle ?? ''}:${String(item.season)}:${String(item.episode)}:${item.title}`;
    if (!data.items.has(key)) data.items.set(key, item);
    return key;
  };

  const sections = list(
    container(await get('/library/sections')).Directory,
  ).filter((section) => section.type === 'movie' || section.type === 'show');
  for (const section of sections) {
    const path = `/library/sections/${encodeURIComponent(text(section.key) ?? '')}/all`;
    // Plex-Typen: 1 Film, 2 Serie, 4 Folge.
    for (const type of section.type === 'show' ? [2, 4] : [1]) {
      for (const entry of await paged(NAME, get, path, {
        type,
        includeGuids: 1,
      })) {
        const key = register(entry);
        if (!key) continue;
        const views = num(entry.viewCount) ?? 0;
        owner.states.set(key, {
          // Bei Serien zählt `viewCount` Folgen; dort gilt nur die Wertung.
          played: entry.type !== 'show' && views > 0,
          playCount: views,
          positionMs: num(entry.viewOffset) ?? 0,
          lastPlayedAt: millis(entry.lastViewedAt),
          rating: num(entry.userRating),
          favorite: false,
        });
      }
    }
  }

  if (userIds.includes(PLEX_OWNER)) {
    data.accounts.set(PLEX_OWNER, owner);
    if (options.playlists) {
      const playlists = await paged(NAME, get, '/playlists', {
        playlistType: 'video',
      });
      for (const playlist of playlists) {
        const id = text(playlist.ratingKey);
        const name = text(playlist.title);
        // Schlaue Listen sind Regeln, keine Auswahl.
        const smart = playlist.smart === true || playlist.smart === '1';
        if (!id || !name || smart) continue;
        const entries = await paged(
          NAME,
          get,
          `/playlists/${encodeURIComponent(id)}/items`,
          { includeGuids: 1 },
        );
        const keys = entries.flatMap((entry) => register(entry) ?? []);
        if (keys.length) owner.playlists.push({ name, keys });
      }
    }
    if (options.watchlist) await watchlist(token, signal, data, owner);
  }

  for (const userId of userIds) {
    if (userId === PLEX_OWNER) continue;
    const account: SourceAccount = { states: new Map(), playlists: [] };
    data.accounts.set(userId, account);
    const history = await paged(NAME, get, '/status/sessions/history/all', {
      accountID: userId,
      sort: 'viewedAt:desc',
    });
    for (const entry of history) {
      const key = register(entry);
      if (!key) continue;
      const before = account.states.get(key);
      const at = millis(entry.viewedAt);
      account.states.set(key, {
        played: true,
        playCount: (before?.playCount ?? 0) + 1,
        positionMs: 0,
        lastPlayedAt: Math.max(before?.lastPlayedAt ?? 0, at ?? 0) || undefined,
        favorite: false,
      });
    }
  }
  return data;
}

/** Die Merkliste liegt bei plex.tv; schlägt das fehl, geht der Rest trotzdem. */
async function watchlist(
  token: string,
  signal: AbortSignal,
  data: SourceData,
  owner: SourceAccount,
): Promise<void> {
  const name = 'plex.tv';
  // Über Kennungen oder Titel und Jahr mit der eigenen Bibliothek verbinden.
  try {
    const entries = await paged(
      name,
      connect(name, DISCOVER, token, signal),
      '/library/sections/watchlist/all',
      { includeGuids: 1 },
    );
    for (const entry of entries) {
      const item = toItem(entry);
      const id = text(entry.ratingKey);
      if (!item || !id) continue;
      const key = `watchlist:${id}`;
      data.items.set(key, item);
      owner.states.set(key, {
        played: false,
        playCount: 0,
        positionMs: 0,
        favorite: true,
      });
    }
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    data.warnings.push(`Merkliste nicht übernommen: ${error.message}`);
  }
}
