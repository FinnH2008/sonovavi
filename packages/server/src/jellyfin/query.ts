/** Übersetzt die Suchparameter von `/Items` in eine Abfrage der Datenbank. */
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';
import { normalizeId, sortTitle, type ItemType } from '@sonovavi/core';
import type { ItemQuery, SortKey, TagKind, Viewer } from '@sonovavi/db';
import { toNamedItem } from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import {
  COLLECTIONS_VIEW_ID,
  findListed,
  libraryFolder,
  mapContext,
  ownAccount,
  PLAYLISTS_VIEW_ID,
  ROOT_ID,
  toDtos,
  userViews,
  visibleLibraries,
} from './data.js';
import { page, type Query, type Subject } from './http.js';
import { matchingPeople, personItems } from './people.js';
import { entryDtos, playlistFolders } from './playlists.js';
import { playlistEntries } from '../playlists.js';

const TYPES: Record<string, ItemType> = {
  movie: 'movie',
  series: 'series',
  season: 'season',
  episode: 'episode',
  video: 'video',
  boxset: 'collection',
  trailer: 'extra',
};

const SORTS: Record<string, SortKey> = {
  sortname: 'title',
  name: 'title',
  seriessortname: 'title',
  datecreated: 'added',
  datelastcontentadded: 'added',
  premieredate: 'released',
  productionyear: 'year',
  communityrating: 'score',
  criticrating: 'critics',
  runtime: 'runtime',
  dateplayed: 'played',
  seriesdateplayed: 'played',
  playcount: 'playCount',
  random: 'random',
  indexnumber: 'number',
  parentindexnumber: 'number',
  airedepisodeorder: 'number',
};

export interface Result {
  Items: BaseItemDto[];
  TotalRecordCount: number;
  StartIndex: number;
}

const nothing = (): Result => ({
  Items: [],
  TotalRecordCount: 0,
  StartIndex: 0,
});

export function mappedTypes(names: readonly string[]): ItemType[] {
  return names.flatMap((name) => TYPES[name.toLowerCase()] ?? []);
}

export function sortOf(query: Query): ItemQuery['sort'] {
  const orders = query.list('sortorder').map((o) => o.toLowerCase());
  const sort = query.list('sortby').flatMap((name, index) => {
    const key = SORTS[name.toLowerCase()];
    if (!key) return [];
    const order = orders[index] ?? orders.at(-1);
    return [{ key, desc: order === 'descending' }];
  });
  return sort.length ? sort : undefined;
}

/** Namen von Genres oder Studios → Kennungen. `null`: verlangt, aber unbekannt. */
function tagIds(
  ctx: AppContext,
  names: readonly string[],
  ids: readonly string[],
  kinds: readonly TagKind[],
): string[] | null | undefined {
  if (!names.length && !ids.length) return undefined;
  const found = [
    ...ids,
    ...names.flatMap((name) =>
      kinds.flatMap(
        (kind) => ctx.store.items.findTagByName(kind, name)?.id ?? [],
      ),
    ),
  ];
  return found.length ? found : null;
}

/** Bedingungen aus Filtern, die für alle Abfragen gleich gelten. */
function filtersOf(ctx: AppContext, query: Query): ItemQuery | null {
  const filters = new Set(query.list('filters').map((f) => f.toLowerCase()));
  const played = filters.has('isplayed')
    ? true
    : filters.has('isunplayed')
      ? false
      : query.bool('isplayed');
  const favorite =
    filters.has('isfavorite') || filters.has('isfavoriteorlikes')
      ? true
      : query.bool('isfavorite');
  const genres = tagIds(ctx, query.list('genres'), query.ids('genreids'), [
    'genre',
  ]);
  const studios = tagIds(ctx, query.list('studios'), query.ids('studioids'), [
    'studio',
    'network',
  ]);
  const keywords = tagIds(ctx, query.list('tags'), [], ['keyword']);
  const personName = query.str('person');
  const person = personName
    ? ctx.store.items.findPersonByName(personName)
    : undefined;
  if (
    genres === null ||
    studios === null ||
    keywords === null ||
    (personName && !person) ||
    query.bool('ismissing') === true ||
    query.bool('isunaired') === true
  ) {
    return null;
  }
  const persons = [...query.ids('personids'), ...(person ? [person.id] : [])];
  const tags = [...(studios ?? []), ...(keywords ?? [])];
  const years = query.list('years').map(Number).filter(Number.isFinite);
  const ratings = query.list('officialratings');
  const prefix = query.str('namestartswith');
  const from = query.str('namestartswithorgreater');
  const to = query.str('namelessthan');
  const score = Number(query.str('mincommunityrating'));
  const excluded = query.ids('excludeitemids');
  const search = query.str('searchterm');
  return {
    ...(search && { search }),
    ...(genres && { genreIds: genres }),
    ...(tags.length && { tagIds: tags }),
    ...(persons.length && { personIds: persons }),
    ...(years.length && { years }),
    ...(ratings.length && { ratingLabels: ratings }),
    ...(prefix && { titlePrefix: sortTitle(prefix) || prefix.toLowerCase() }),
    ...(from && { titleFrom: from.toLowerCase() }),
    ...(to && { titleTo: to.toLowerCase() }),
    ...(score > 0 && { minScore: score }),
    ...(excluded.length && { excludeIds: excluded }),
    ...(played !== undefined && { played }),
    ...(favorite !== undefined && { favorite }),
    ...((filters.has('isresumable') || query.bool('isresumable')) && {
      resumable: true,
    }),
    ...(query.bool('is4k') !== undefined && { is4k: query.bool('is4k') }),
    ...(query.bool('ishdr') !== undefined && { isHdr: query.bool('ishdr') }),
  };
}

/** Wo gesucht wird und welche Arten dort ohne Angabe gemeint sind. */
function scopeOf(
  ctx: AppContext,
  parentId: string,
  viewer: Viewer,
  recursive: boolean,
): { query: ItemQuery; types: ItemType[] } | null {
  const top: ItemType[] = ['movie', 'series', 'video'];
  const everything: ItemType[] = [
    'movie',
    'series',
    'season',
    'episode',
    'video',
  ];
  if (!parentId || parentId === ROOT_ID) {
    return { query: {}, types: everything };
  }
  if (parentId === COLLECTIONS_VIEW_ID) {
    return { query: {}, types: ['collection'] };
  }
  const library = visibleLibraries(ctx, viewer).find((l) => l.id === parentId);
  if (library) {
    return {
      query: { libraryId: library.id },
      types: recursive ? everything : top,
    };
  }
  const item = findListed(ctx, parentId, viewer);
  switch (item?.type) {
    case 'series':
      return recursive
        ? { query: { seriesId: item.id }, types: ['season', 'episode'] }
        : { query: { parentId: item.id }, types: ['season'] };
    case 'season':
      return { query: { parentId: item.id }, types: ['episode'] };
    case 'collection':
      return {
        query: { collectionId: item.id },
        types: ['movie', 'series', 'season', 'episode', 'video'],
      };
    default:
      return null;
  }
}

export function queryItems(
  ctx: AppContext,
  subject: Subject,
  query: Query,
): Result {
  const { viewer, user } = subject;
  const context = mapContext(ctx, user, query.list('fields'));
  const start = Math.max(0, query.int('startindex') ?? 0);
  const limit = query.int('limit');

  const own = ownAccount(subject);
  const ids = query.ids('ids');
  if (ids.length) {
    const libraries = visibleLibraries(ctx, viewer);
    const items = ids.flatMap((id) => {
      const playlist = own ? ctx.store.playlists.get(id, user.id) : undefined;
      if (playlist) return playlistFolders(ctx, [playlist], viewer);
      const library = libraries.find((l) => l.id === id);
      if (library) return [libraryFolder(ctx, library, viewer)];
      const item = findListed(ctx, id, viewer);
      return item ? toDtos(ctx, viewer, [item], context) : [];
    });
    return page(items, query);
  }

  const wanted = query.list('includeitemtypes').map((t) => t.toLowerCase());
  const parentId = normalizeId(query.str('parentid') ?? '');
  const recursive = query.bool('recursive') === true;
  const search = query.str('searchterm');

  if (wanted.includes('person')) {
    const people = matchingPeople(ctx, viewer, search ?? '');
    return page(personItems(ctx, people), query);
  }
  if (wanted.includes('genre') || wanted.includes('studio')) {
    const kind = wanted.includes('genre') ? 'Genre' : 'Studio';
    const tags = ctx.store.items
      .listTags(kind === 'Genre' ? ['genre'] : ['studio', 'network'], viewer)
      .filter(
        (tag) =>
          !search || tag.name.toLowerCase().includes(search.toLowerCase()),
      )
      .map((tag) => toNamedItem({ ...tag, serverId: ctx.serverId, kind }));
    return page(tags, query);
  }
  // Wiedergabelisten stehen nicht in der Titeltabelle.
  if (
    parentId === PLAYLISTS_VIEW_ID ||
    (wanted.length === 1 && wanted[0] === 'playlist')
  ) {
    const filtered =
      query.bool('isfavorite') === true ||
      query.list('filters').some((f) => /isfavorite/i.test(f)) ||
      (wanted.length > 0 && !wanted.includes('playlist'));
    const rows =
      own && !filtered
        ? ctx.store.playlists
            .list(user.id)
            .filter(
              (row) =>
                !search ||
                row.name.toLowerCase().includes(search.toLowerCase()),
            )
        : [];
    const result = page(rows, query);
    return { ...result, Items: playlistFolders(ctx, result.Items, viewer) };
  }
  if (own && parentId && ctx.store.playlists.get(parentId, user.id)) {
    const types = mappedTypes(wanted);
    const result = page(
      playlistEntries(ctx, parentId, viewer).filter(
        ({ item }) => !wanted.length || types.includes(item.type),
      ),
      query,
    );
    return { ...result, Items: entryDtos(ctx, viewer, result.Items, context) };
  }
  if (
    wanted.includes('collectionfolder') ||
    wanted.includes('userview') ||
    (!parentId &&
      !recursive &&
      !wanted.length &&
      !search &&
      !query.list('filters').length &&
      query.bool('isfavorite') === undefined &&
      !query.list('personids').length)
  ) {
    return page(userViews(ctx, viewer, own), query);
  }

  const scope = scopeOf(ctx, parentId, viewer, recursive || Boolean(search));
  const filters = filtersOf(ctx, query);
  if (!scope || !filters) return nothing();

  let types = wanted.length ? mappedTypes(wanted) : scope.types;
  if (!wanted.length && !parentId && query.list('personids').length) {
    types = ['movie', 'series', 'video'];
  }
  const filterNames = query.list('filters').map((f) => f.toLowerCase());
  if (filterNames.includes('isfolder')) {
    types = types.filter((t) => t === 'series' || t === 'season');
  }
  if (filterNames.includes('isnotfolder')) {
    types = types.filter((t) => t !== 'series' && t !== 'season');
  }
  const excluded = mappedTypes(query.list('excludeitemtypes'));
  types = types.filter((type) => !excluded.includes(type));
  const media = query.list('mediatypes').map((m) => m.toLowerCase());
  if (media.length) {
    types = media.includes('video')
      ? types.filter((t) => ['movie', 'episode', 'video', 'extra'].includes(t))
      : [];
  }
  if (!types.length) return nothing();

  const sort =
    sortOf(query) ??
    (search
      ? undefined
      : scope.query.collectionId
        ? [{ key: 'position' as const }]
        : types.every((t) => t === 'season' || t === 'episode')
          ? [{ key: 'number' as const }]
          : undefined);
  const full: ItemQuery = {
    ...filters,
    ...scope.query,
    types,
    ...(sort && { sort }),
  };
  const rows = ctx.store.items.list(
    { ...full, offset: start, ...(limit !== undefined && { limit }) },
    viewer,
  );
  return {
    Items: toDtos(ctx, viewer, rows, context),
    TotalRecordCount:
      query.bool('enabletotalrecordcount') === false
        ? start + rows.length
        : ctx.store.items.count(full, viewer),
    StartIndex: start,
  };
}
