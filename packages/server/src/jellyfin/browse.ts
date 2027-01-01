/** Stöbern: Ansichten, Listen, Einzeltitel, Serien, Namen und Suche. */
import type {
  BaseItemDto,
  RecommendationDto,
  SearchHint,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { normalizeId, NotFoundError, type ItemType } from '@sonovavi/core';
import type { ListedItem, TagKind } from '@sonovavi/db';
import {
  sourceIdOf,
  toFolderItem,
  toMediaSource,
  toNamedItem,
  defaultTracks,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import {
  COLLECTIONS_VIEW_ID,
  findListed,
  findPlayable,
  libraryFolder,
  mapContext,
  ownAccount,
  PLAYLISTS_VIEW_ID,
  ROOT_ID,
  toDtos,
  trackPreferences,
  userViews,
  visibleLibraries,
} from './data.js';
import {
  emptyResult,
  identityOf,
  idParam,
  page,
  param,
  queryOf,
  subjectOf,
  type Query,
  type Subject,
} from './http.js';
import { INTRO_ID, introFile, introItem, preferencesOf } from './intro.js';
import {
  matchingPeople,
  personItem,
  personItems,
  personVisible,
} from './people.js';
import { playlistFolders } from './playlists.js';
import { mappedTypes, queryItems } from './query.js';

const LIST_LIMIT = 500;

export function browseRoutes(app: FastifyInstance, ctx: AppContext): void {
  const get = (
    urls: readonly string[],
    handler: (request: FastifyRequest) => unknown,
  ) => {
    for (const url of urls) app.get(url, handler);
  };
  const subject = (request: FastifyRequest) => subjectOf(ctx, request);
  const dtos = (
    who: Subject,
    rows: readonly ListedItem[],
    query: Query,
  ): BaseItemDto[] =>
    toDtos(
      ctx,
      who.viewer,
      rows,
      mapContext(ctx, who.user, query.list('fields')),
    );
  const visible = (request: FastifyRequest) => {
    const who = subject(request);
    const item = findListed(ctx, idParam(request), who.viewer);
    if (!item) throw new NotFoundError();
    return { who, item, query: queryOf(request) };
  };

  // Ansichten ---------------------------------------------------------------
  get(['/UserViews', '/Users/:userId/Views'], (request) => {
    const who = subject(request);
    const views = userViews(ctx, who.viewer, ownAccount(who));
    return { Items: views, TotalRecordCount: views.length, StartIndex: 0 };
  });
  get(
    ['/UserViews/GroupingOptions', '/Users/:userId/GroupingOptions'],
    (request) =>
      visibleLibraries(ctx, subject(request).viewer).map((library) => ({
        Name: library.name,
        Id: library.id,
      })),
  );
  get(['/Items/Root', '/Users/:userId/Items/Root'], (request) => {
    subject(request);
    return rootFolder(ctx);
  });

  // Listen -------------------------------------------------------------------
  get(['/Items', '/Users/:userId/Items'], (request) =>
    queryItems(ctx, subject(request), queryOf(request)),
  );

  get(['/UserItems/Resume', '/Users/:userId/Items/Resume'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const media = query.list('mediatypes').map((m) => m.toLowerCase());
    if (media.length && !media.includes('video')) return emptyResult();
    const types = mappedTypes(query.list('includeitemtypes'));
    const parentId = normalizeId(query.str('parentid') ?? '');
    const rows = ctx.store.items
      .getMany(
        ctx.store.watching.resumeIds(who.user.id, LIST_LIMIT),
        who.viewer,
      )
      .filter((item) => !types.length || types.includes(item.type))
      .filter(
        (item) =>
          !parentId ||
          item.library_id === parentId ||
          item.series_id === parentId,
      );
    const result = page(rows, query);
    return { ...result, Items: dtos(who, result.Items, query) };
  });

  get(['/Items/Latest', '/Users/:userId/Items/Latest'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const parentId = normalizeId(query.str('parentid') ?? '');
    const library = visibleLibraries(ctx, who.viewer).find(
      (l) => l.id === parentId,
    );
    if (parentId && !library) return [];
    const asked = mappedTypes(query.list('includeitemtypes'));
    const types: ItemType[] = asked.length
      ? asked
      : library?.kind === 'shows'
        ? [query.bool('groupitems') === false ? 'episode' : 'series']
        : library
          ? [library.kind === 'movies' ? 'movie' : 'video']
          : ['movie', 'series', 'video'];
    const hidePlayed =
      (JSON.parse(who.user.jellyfin_config) as { HidePlayedInLatest?: boolean })
        .HidePlayedInLatest !== false;
    const played = query.bool('isplayed') ?? (hidePlayed ? false : undefined);
    const rows = ctx.store.items.list(
      {
        types,
        ...(library && { libraryId: library.id }),
        ...(played !== undefined && { played }),
        sort: [{ key: 'added', desc: true }],
        limit: query.int('limit') ?? 20,
      },
      who.viewer,
    );
    return dtos(who, rows, query);
  });

  get(['/Items/Suggestions', '/Users/:userId/Suggestions'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const rows = ctx.store.items.list(
      {
        types: ['movie', 'series'],
        played: false,
        sort: [{ key: 'random' }],
        limit: query.int('limit') ?? 20,
      },
      who.viewer,
    );
    return {
      Items: dtos(who, rows, query),
      TotalRecordCount: rows.length,
      StartIndex: 0,
    };
  });

  get(['/Items/Counts'], (request) => {
    const { viewer } = subject(request);
    const count = (type: ItemType) =>
      ctx.store.items.count({ types: [type] }, viewer);
    const movies = count('movie');
    const series = count('series');
    const episodes = count('episode');
    return {
      MovieCount: movies,
      SeriesCount: series,
      EpisodeCount: episodes,
      ArtistCount: 0,
      ProgramCount: 0,
      TrailerCount: 0,
      SongCount: 0,
      AlbumCount: 0,
      MusicVideoCount: 0,
      BoxSetCount: count('collection'),
      BookCount: 0,
      ItemCount: movies + series + episodes,
    };
  });

  // Einzeltitel --------------------------------------------------------------
  get(['/Items/:id', '/Users/:userId/Items/:id'], async (request) => {
    const who = subject(request);
    const id = idParam(request);
    const context = mapContext(ctx, who.user, 'all');
    if (id === INTRO_ID) {
      const file = await introFile(ctx);
      if (!file) throw new NotFoundError();
      return introDto(ctx, who, file);
    }
    const library = visibleLibraries(ctx, who.viewer).find((l) => l.id === id);
    if (library) return libraryFolder(ctx, library, who.viewer);
    if (id === ROOT_ID) return rootFolder(ctx);
    if (id === COLLECTIONS_VIEW_ID || id === PLAYLISTS_VIEW_ID) {
      const views = userViews(ctx, who.viewer, ownAccount(who));
      const view = views.find((v) => v.Id === id);
      if (view) return view;
    }
    const playlist = ownAccount(who)
      ? ctx.store.playlists.get(id, who.user.id)
      : undefined;
    if (playlist) return playlistFolders(ctx, [playlist], who.viewer)[0];
    const item = findListed(ctx, id, who.viewer);
    if (item) return toDtos(ctx, who.viewer, [item], context)[0];
    const part = await findPlayable(ctx, id, who.viewer);
    const file = part?.files[0];
    if (part && file) {
      const [owner] = toDtos(ctx, who.viewer, [part.item], context);
      return {
        ...owner,
        Id: file.id,
        MediaSources: [
          toMediaSource(file, {
            id: file.id,
            defaults: defaultTracks(file, trackPreferences(who.user)),
          }),
        ],
      };
    }
    const person = ctx.store.items.getPerson(id);
    if (person && personVisible(ctx, id, who.viewer)) {
      return personItem(ctx, person);
    }
    const tag = ctx.store.items.getTag(id);
    if (tag && tag.kind !== 'keyword') {
      return toNamedItem({
        id: tag.id,
        name: tag.name,
        serverId: ctx.serverId,
        kind: tag.kind === 'genre' ? 'Genre' : 'Studio',
      });
    }
    throw new NotFoundError();
  });

  get(
    [
      '/Items/:id/Similar',
      '/Movies/:id/Similar',
      '/Shows/:id/Similar',
      '/Trailers/:id/Similar',
    ],
    (request) => {
      const { who, item, query } = visible(request);
      const ids = ctx.store.items.similarIds(
        item.series_id ?? item.id,
        query.int('limit') ?? 12,
      );
      const rows = ctx.store.items.getMany(ids, who.viewer);
      return {
        Items: dtos(who, rows, query),
        TotalRecordCount: rows.length,
        StartIndex: 0,
      };
    },
  );

  const extrasOf = (
    request: FastifyRequest,
    keep: (kind: string | null) => boolean,
  ) => {
    const { who, item, query } = visible(request);
    const rows = ctx.store.items
      .children(item.id, 'extra')
      .filter((extra) => keep(extra.extra_kind))
      .flatMap((extra) => findListed(ctx, extra.id, who.viewer) ?? []);
    return { who, items: dtos(who, rows, query) };
  };

  get(
    ['/Items/:id/SpecialFeatures', '/Users/:userId/Items/:id/SpecialFeatures'],
    (request) =>
      extrasOf(request, (kind) => kind !== 'trailer' && kind !== 'theme').items,
  );
  get(
    ['/Items/:id/LocalTrailers', '/Users/:userId/Items/:id/LocalTrailers'],
    (request) => extrasOf(request, (kind) => kind === 'trailer').items,
  );

  const themeResult = (items: BaseItemDto[], ownerId: string) => ({
    Items: items,
    TotalRecordCount: items.length,
    StartIndex: 0,
    OwnerId: ownerId,
  });
  get(['/Items/:id/ThemeVideos'], (request) =>
    themeResult(
      extrasOf(request, (kind) => kind === 'theme').items,
      idParam(request),
    ),
  );
  get(['/Items/:id/ThemeSongs'], (request) => {
    visible(request);
    return themeResult([], idParam(request));
  });
  get(['/Items/:id/ThemeMedia'], (request) => {
    const id = idParam(request);
    return {
      ThemeVideosResult: themeResult(
        extrasOf(request, (kind) => kind === 'theme').items,
        id,
      ),
      ThemeSongsResult: themeResult([], id),
      SoundtrackSongsResult: themeResult([], id),
    };
  });

  get(['/Items/:id/CriticReviews'], (request) => {
    visible(request);
    return emptyResult();
  });

  get(['/Items/:id/Collections'], (request) => {
    const { who, item, query } = visible(request);
    const rows = ctx.store.items.getMany(
      ctx.store.items.collectionsOf(item.id),
      who.viewer,
    );
    const result = page(rows, query);
    return { ...result, Items: dtos(who, result.Items, query) };
  });

  get(['/Items/:id/Ancestors'], (request) => {
    const { who, item, query } = visible(request);
    const chain = [item.parent_id, item.series_id]
      .filter((id): id is string => Boolean(id) && id !== item.id)
      .filter((id, index, all) => all.indexOf(id) === index)
      .flatMap((id) => findListed(ctx, id, who.viewer) ?? []);
    const library = visibleLibraries(ctx, who.viewer).find(
      (l) => l.id === item.library_id,
    );
    return [
      ...dtos(who, chain, query),
      ...(library ? [libraryFolder(ctx, library, who.viewer)] : []),
      rootFolder(ctx),
    ];
  });

  get(['/Videos/:id/AdditionalParts'], async (request) => {
    const who = subject(request);
    const playable = await findPlayable(ctx, idParam(request), who.viewer);
    if (!playable) throw new NotFoundError();
    const parts = playable.files.filter(
      (file) => file.part !== null && file.part > 1,
    );
    const [owner] = parts.length
      ? toDtos(
          ctx,
          who.viewer,
          [playable.item],
          mapContext(ctx, who.user, queryOf(request).list('fields')),
        )
      : [];
    const items = parts.map((file) => ({
      ...owner,
      Id: file.id,
      Name: `${playable.item.title} · Teil ${file.part}`,
      MediaSources: [
        toMediaSource(file, {
          id: sourceIdOf(file.id, file, [file]),
          defaults: defaultTracks(file, trackPreferences(who.user)),
        }),
      ],
    }));
    return { Items: items, TotalRecordCount: items.length, StartIndex: 0 };
  });

  get(
    ['/Items/:id/Intros', '/Users/:userId/Items/:id/Intros'],
    async (request) => {
      const who = subject(request);
      const playable = await findPlayable(ctx, idParam(request), who.viewer);
      if (!playable) throw new NotFoundError();
      const { item } = playable;
      // Beim Weiterschauen ist der Saal schon dunkel.
      if (playable.intro || item.position_ms > 0 || item.type === 'extra') {
        return emptyResult();
      }
      const preferences = preferencesOf(who.user);
      const context = mapContext(ctx, who.user, ['MediaSources']);
      const items: BaseItemDto[] =
        item.type === 'movie'
          ? toDtos(
              ctx,
              who.viewer,
              randomTrailers(
                ctx,
                who,
                item.id,
                preferences.trailersBeforeMovie,
              ),
              context,
            )
          : [];
      const wanted =
        preferences.introBeforePlay === 'always' ||
        (preferences.introBeforePlay === 'movies' && item.type === 'movie');
      const file = wanted ? await introFile(ctx) : undefined;
      if (file) items.push(introDto(ctx, who, file));
      return { Items: items, TotalRecordCount: items.length, StartIndex: 0 };
    },
  );

  // Filter -------------------------------------------------------------------
  const filterScope = (request: FastifyRequest) => {
    const { viewer } = subject(request);
    const query = queryOf(request);
    const parentId = normalizeId(query.str('parentid') ?? '');
    const library = visibleLibraries(ctx, viewer).find(
      (l) => l.id === parentId,
    );
    const asked = mappedTypes(query.list('includeitemtypes'));
    const types: ItemType[] = asked.length
      ? asked
      : ['movie', 'series', 'video'];
    const tags = (kinds: TagKind[]) =>
      ctx.store.items
        .listTags(kinds, viewer, library?.id, types)
        .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return { viewer, library, types, tags };
  };

  get(['/Items/Filters'], (request) => {
    const { viewer, library, types, tags } = filterScope(request);
    const labels = ctx.store.items.listRatingLabels().filter(
      (label) =>
        ctx.store.items.count(
          {
            types,
            ratingLabels: [label],
            ...(library && { libraryId: library.id }),
          },
          viewer,
        ) > 0,
    );
    return {
      Genres: tags(['genre']).map((tag) => tag.name),
      Tags: tags(['keyword']).map((tag) => tag.name),
      OfficialRatings: labels,
      Years: ctx.store.items.listYears(viewer, library?.id, types),
    };
  });
  get(['/Items/Filters2'], (request) => {
    const { tags } = filterScope(request);
    return {
      Genres: tags(['genre']).map((tag) => ({ Name: tag.name, Id: tag.id })),
      Tags: tags(['keyword']).map((tag) => tag.name),
      AudioLanguages: [],
      SubtitleLanguages: [],
    };
  });

  // Serien -------------------------------------------------------------------
  get(['/Shows/NextUp'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const seriesId = normalizeId(query.str('seriesid') ?? '');
    let ids = ctx.store.watching
      .nextUp(who.user.id, LIST_LIMIT, seriesId || undefined)
      .map((row) => row.id);
    if (seriesId && !ids.length) {
      const started = ctx.store.items.count(
        { types: ['episode'], seriesId, played: true },
        who.viewer,
      );
      const first = !started && ctx.store.watching.firstEpisode(seriesId);
      if (first) ids = [first];
    }
    const resumable = query.bool('enableresumable') !== false;
    const parentId = normalizeId(query.str('parentid') ?? '');
    const rows = ctx.store.items
      .getMany(ids, who.viewer)
      .filter((item) => resumable || item.position_ms === 0)
      .filter((item) => !parentId || item.library_id === parentId);
    const result = page(rows, query);
    return { ...result, Items: dtos(who, result.Items, query) };
  });

  get(['/Shows/Upcoming'], (request) => {
    subject(request);
    return emptyResult();
  });

  get(['/Shows/:id/Seasons'], (request) => {
    const { who, item, query } = visible(request);
    const special = query.bool('isspecialseason');
    const rows = ctx.store.items
      .list(
        { types: ['season'], parentId: item.id, sort: [{ key: 'number' }] },
        who.viewer,
      )
      .filter(
        (season) =>
          special === undefined || (season.season_number === 0) === special,
      );
    const result = page(rows, query);
    return { ...result, Items: dtos(who, result.Items, query) };
  });

  get(['/Shows/:id/Episodes'], (request) => {
    const { who, item, query } = visible(request);
    const seasonId = normalizeId(query.str('seasonid') ?? '');
    const season = query.int('season');
    if (query.bool('ismissing') === true) return emptyResult();
    let rows = ctx.store.items.list(
      {
        types: ['episode'],
        seriesId: item.id,
        ...(seasonId && { parentId: seasonId }),
        ...(season !== undefined && { seasonNumber: season }),
        sort: [{ key: 'number' }],
      },
      who.viewer,
    );
    const startId = normalizeId(query.str('startitemid') ?? '');
    if (startId) {
      const at = rows.findIndex((episode) => episode.id === startId);
      rows = at < 0 ? [] : rows.slice(at);
    }
    const around = normalizeId(query.str('adjacentto') ?? '');
    if (around) {
      // Vorherige, diese und nächste Folge: daraus blättern die Apps weiter.
      const at = rows.findIndex((episode) => episode.id === around);
      rows = at < 0 ? [] : rows.slice(Math.max(0, at - 1), at + 2);
    }
    const result = page(rows, query);
    return { ...result, Items: dtos(who, result.Items, query) };
  });

  // Empfehlungen -------------------------------------------------------------
  get(['/Movies/Recommendations'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const seeds = ctx.store.items.list(
      {
        types: ['movie'],
        played: true,
        sort: [{ key: 'played', desc: true }],
        limit: query.int('categorylimit') ?? 5,
      },
      who.viewer,
    );
    return seeds.flatMap((seed): RecommendationDto[] => {
      const rows = ctx.store.items
        .getMany(ctx.store.items.similarIds(seed.id, 24), who.viewer)
        .filter((item) => item.type === 'movie' && !item.played)
        .slice(0, query.int('itemlimit') ?? 8);
      return rows.length
        ? [
            {
              Items: dtos(who, rows, query),
              RecommendationType: 'SimilarToRecentlyPlayed',
              BaselineItemName: seed.title,
              CategoryId: seed.id,
            },
          ]
        : [];
    });
  });

  // Namen --------------------------------------------------------------------
  const tagList = (
    request: FastifyRequest,
    kinds: TagKind[],
    kind: 'Genre' | 'Studio',
  ) => {
    const { viewer } = subject(request);
    const query = queryOf(request);
    const parentId = normalizeId(query.str('parentid') ?? '');
    const asked = mappedTypes(query.list('includeitemtypes'));
    const search = query.str('searchterm')?.toLowerCase();
    const items = ctx.store.items
      .listTags(
        kinds,
        viewer,
        visibleLibraries(ctx, viewer).find((l) => l.id === parentId)?.id,
        asked.length ? asked : undefined,
      )
      .filter((tag) => !search || tag.name.toLowerCase().includes(search))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map((tag) => toNamedItem({ ...tag, serverId: ctx.serverId, kind }));
    return page(items, query);
  };
  get(['/Genres'], (request) => tagList(request, ['genre'], 'Genre'));
  get(['/Studios'], (request) =>
    tagList(request, ['studio', 'network'], 'Studio'),
  );
  get(['/Genres/:name', '/Studios/:name'], (request) => {
    subject(request);
    const name = param(request, 'name');
    const genre = request.url.toLowerCase().startsWith('/genres');
    const tag = genre
      ? ctx.store.items.findTagByName('genre', name)
      : (ctx.store.items.findTagByName('studio', name) ??
        ctx.store.items.findTagByName('network', name));
    if (!tag) throw new NotFoundError();
    return toNamedItem({
      id: tag.id,
      name: tag.name,
      serverId: ctx.serverId,
      kind: genre ? 'Genre' : 'Studio',
    });
  });

  get(['/Years'], (request) => {
    const { viewer } = subject(request);
    const items = ctx.store.items.listYears(viewer).map((year) =>
      toNamedItem({
        id: String(year).padStart(32, '0'),
        name: String(year),
        serverId: ctx.serverId,
        kind: 'Year',
      }),
    );
    return page(items, queryOf(request));
  });

  get(['/Persons'], (request) => {
    const { viewer } = subject(request);
    const query = queryOf(request);
    return page(
      personItems(
        ctx,
        matchingPeople(ctx, viewer, query.str('searchterm') ?? ''),
      ),
      query,
    );
  });
  get(['/Persons/:name'], (request) => {
    const { viewer } = subject(request);
    const person = ctx.store.items.findPersonByName(param(request, 'name'));
    if (!person || !personVisible(ctx, person.id, viewer)) {
      throw new NotFoundError();
    }
    return personItem(ctx, person);
  });

  get(['/Artists', '/Artists/AlbumArtists', '/MusicGenres'], (request) => {
    identityOf(ctx, request);
    return emptyResult();
  });

  // Suche --------------------------------------------------------------------
  get(['/Search/Hints'], (request) => {
    const who = subject(request);
    const query = queryOf(request);
    const term = query.str('searchterm');
    if (!term) return { SearchHints: [], TotalRecordCount: 0 };
    const asked = query.list('includeitemtypes').map((t) => t.toLowerCase());
    const types = asked.length
      ? mappedTypes(asked)
      : (['movie', 'series', 'episode', 'video', 'collection'] as ItemType[]);
    const rows = types.length
      ? ctx.store.items.list({ types, search: term, limit: 100 }, who.viewer)
      : [];
    const hints: SearchHint[] = toDtos(
      ctx,
      who.viewer,
      rows,
      mapContext(ctx, who.user, []),
    ).map((item) => ({
      ItemId: item.Id ?? '',
      Id: item.Id ?? '',
      Name: item.Name ?? '',
      Type: item.Type ?? 'Video',
      MediaType: item.MediaType ?? 'Unknown',
      Artists: [],
      ProductionYear: item.ProductionYear ?? null,
      PrimaryImageTag: item.ImageTags?.Primary ?? null,
      RunTimeTicks: item.RunTimeTicks ?? null,
      IndexNumber: item.IndexNumber ?? null,
      ParentIndexNumber: item.ParentIndexNumber ?? null,
      Series: item.SeriesName ?? null,
    }));
    if (
      query.bool('includepeople') !== false &&
      (!asked.length || asked.includes('person'))
    ) {
      for (const person of matchingPeople(ctx, who.viewer, term).slice(0, 20)) {
        const item = personItem(ctx, person);
        hints.push({
          ItemId: person.id,
          Id: person.id,
          Name: person.name,
          Type: 'Person',
          MediaType: 'Unknown',
          Artists: [],
          PrimaryImageTag: item.ImageTags?.Primary ?? null,
        });
      }
    }
    const start = query.int('startindex') ?? 0;
    const limit = query.int('limit');
    return {
      SearchHints: hints.slice(start, limit ? start + limit : undefined),
      TotalRecordCount: hints.length,
    };
  });
}

function rootFolder(ctx: AppContext): BaseItemDto {
  return toFolderItem({
    id: ROOT_ID,
    name: 'Mediathek',
    serverId: ctx.serverId,
    kind: 'AggregateFolder',
  });
}

function introDto(
  ctx: AppContext,
  who: Subject,
  file: NonNullable<Awaited<ReturnType<typeof introFile>>>,
): BaseItemDto {
  const [dto] = toDtos(
    ctx,
    who.viewer,
    [introItem(file)],
    mapContext(ctx, who.user, []),
  );
  return {
    ...dto,
    LocationType: 'FileSystem',
    VideoType: 'VideoFile',
    Container: file.container,
    MediaSources: [
      toMediaSource(file, {
        id: INTRO_ID,
        defaults: defaultTracks(file, trackPreferences(who.user)),
      }),
    ],
  };
}

/** Trailer anderer Filme, die diese Person sehen darf. */
function randomTrailers(
  ctx: AppContext,
  who: Subject,
  except: string,
  count: number,
): ListedItem[] {
  if (count <= 0) return [];
  const movies = ctx.store.items.list(
    {
      types: ['movie'],
      excludeIds: [except],
      sort: [{ key: 'random' }],
      limit: 60,
    },
    who.viewer,
  );
  const result: ListedItem[] = [];
  for (const movie of movies) {
    const extra = ctx.store.items
      .children(movie.id, 'extra')
      .find((child) => child.extra_kind === 'trailer');
    const listed = extra && findListed(ctx, extra.id, who.viewer);
    if (listed) result.push(listed);
    if (result.length >= count) break;
  }
  return result;
}
