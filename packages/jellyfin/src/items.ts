import type {
  BaseItemDto,
  BaseItemKind,
  BaseItemPerson,
  ExtraType,
  PersonKind,
  TrickplayInfoDto,
  UserItemDataDto,
} from '@jellyfin/sdk/lib/generated-client/models';
import {
  stableId,
  type CreditKind,
  type ExtraKind,
  type ItemType,
} from '@sonovavi/core';
import type {
  CreditRow,
  ImageRow,
  ItemRow,
  ListedItem,
  MediaFile,
  PersonRow,
  TagRow,
  TrickplayInfo,
} from '@sonovavi/db';
import { isoDate, isoDay, jellyfinContainer, toTicks } from './common.js';
import type { TrackPreferences } from './decide.js';
import { imagesOfType, type ImageTypeName } from './images.js';
import { sourceTag, toMediaSource } from './media-source.js';
import { toMediaStream } from './streams.js';
import { defaultTracks } from './tracks.js';

export interface Relative {
  item: ItemRow;
  images: ImageRow[];
}

export interface ItemData {
  item: ListedItem;
  images: ImageRow[];
  files: MediaFile[];
  tags: TagRow[];
  providerIds?: Record<string, string>;
  credits?: CreditRow[];
  series?: Relative;
  season?: Relative;
  trickplay?: Map<string, TrickplayInfo>;
  /** Folgen in Serie oder Staffel insgesamt. */
  episodeCount?: number;
  trailerCount?: number;
  specialCount?: number;
  /** Zuletzt gewählte Spuren dieser Person. */
  remembered?: { audio: number | null; subtitle: number | null };
}

export interface MapContext {
  serverId: string;
  preferences: TrackPreferences;
  /** Verlangte Zusatzfelder (klein geschrieben); `all` für Einzelansichten. */
  fields: ReadonlySet<string> | 'all';
  /** Ob das Konto herunterladen darf; ohne Angabe ja. */
  canDownload?: boolean;
}

export function wants(context: MapContext, field: string): boolean {
  return context.fields === 'all' || context.fields.has(field.toLowerCase());
}

const KINDS: Record<ItemType, BaseItemKind> = {
  movie: 'Movie',
  series: 'Series',
  season: 'Season',
  episode: 'Episode',
  video: 'Video',
  extra: 'Video',
  collection: 'BoxSet',
};

const EXTRA_TYPES: Record<ExtraKind, ExtraType> = {
  trailer: 'Trailer',
  behind: 'BehindTheScenes',
  deleted: 'DeletedScene',
  interview: 'Interview',
  featurette: 'Featurette',
  scene: 'Scene',
  short: 'Short',
  theme: 'ThemeVideo',
  other: 'Clip',
};

export function itemKind(
  item: Pick<ItemRow, 'type' | 'extra_kind'>,
): BaseItemKind {
  return item.type === 'extra' && item.extra_kind === 'trailer'
    ? 'Trailer'
    : KINDS[item.type];
}

const STATUS: Record<string, string> = {
  running: 'Continuing',
  continuing: 'Continuing',
  ended: 'Ended',
  canceled: 'Ended',
  planned: 'Unreleased',
};

const PROVIDERS: Record<string, string> = {
  tmdb: 'Tmdb',
  imdb: 'Imdb',
  tvdb: 'Tvdb',
  tvmaze: 'TvMaze',
  anilist: 'AniList',
  trakt: 'Trakt',
};

export function providerIds(
  ids: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(ids).map(([key, value]) => [
      PROVIDERS[key.toLowerCase()] ?? key,
      value,
    ]),
  );
}

function externalUrls(
  type: ItemType,
  ids: Record<string, string>,
): { Name: string; Url: string }[] {
  const urls: { Name: string; Url: string }[] = [];
  if (ids.imdb) {
    urls.push({
      Name: 'IMDb',
      Url: `https://www.imdb.com/title/${ids.imdb}`,
    });
  }
  if (ids.tmdb && (type === 'movie' || type === 'series')) {
    urls.push({
      Name: 'TheMovieDb',
      Url: `https://www.themoviedb.org/${type === 'movie' ? 'movie' : 'tv'}/${ids.tmdb}`,
    });
  }
  return urls;
}

const PERSON_KINDS: Record<CreditKind, PersonKind> = {
  actor: 'Actor',
  guest: 'GuestStar',
  director: 'Director',
  writer: 'Writer',
  creator: 'Creator',
  producer: 'Producer',
  composer: 'Composer',
  camera: 'Unknown',
  editor: 'Editor',
};

const PERSON_ROLES: Partial<Record<CreditKind, string>> = {
  director: 'Regie',
  writer: 'Drehbuch',
  creator: 'Idee',
  producer: 'Produktion',
  composer: 'Musik',
  camera: 'Kamera',
  editor: 'Schnitt',
};

export function personImageTag(
  person: Pick<PersonRow, 'image_url' | 'image_path'>,
): string | undefined {
  const source = person.image_path ?? person.image_url;
  return source ? stableId('person-image', source) : undefined;
}

function toPerson(credit: CreditRow): BaseItemPerson {
  const tag = personImageTag(credit);
  return {
    Id: credit.person_id,
    Name: credit.name,
    Type: PERSON_KINDS[credit.kind],
    Role: credit.role || (PERSON_ROLES[credit.kind] ?? ''),
    ...(tag && { PrimaryImageTag: tag }),
  };
}

export interface WatchState {
  position_ms: number;
  played: number;
  play_count: number;
  last_played_at: number | null;
  favorite: number;
  stars: number | null;
}

export const UNWATCHED: WatchState = {
  position_ms: 0,
  played: 0,
  play_count: 0,
  last_played_at: null,
  favorite: 0,
  stars: null,
};

/**
 * Bei mehreren Teilen ist die Stelle im ganzen Film gemerkt. Apps beginnen mit
 * Teil eins und verstehen keine Stelle dahinter.
 */
export function resumable<T extends WatchState>(
  state: T,
  files: readonly MediaFile[],
): T {
  const first = sourceFiles(files)[0];
  return first?.part && state.position_ms >= first.durationMs
    ? { ...state, position_ms: 0 }
    : state;
}

export function toUserData(
  itemId: string,
  state: WatchState,
  extra: {
    durationMs?: number;
    unplayed?: number | null;
    total?: number;
  } = {},
): UserItemDataDto {
  const { unplayed, total, durationMs } = extra;
  const folder = unplayed !== undefined && unplayed !== null;
  const percentage = folder
    ? total
      ? ((total - unplayed) / total) * 100
      : undefined
    : state.position_ms > 0 && durationMs
      ? Math.min(100, (state.position_ms / durationMs) * 100)
      : undefined;
  return {
    // Ohne Schlüssel bricht Swiftfin das Lesen der ganzen Antwort ab.
    Key: itemId,
    ItemId: itemId,
    PlaybackPositionTicks: toTicks(state.position_ms),
    PlayCount: state.play_count,
    IsFavorite: state.favorite === 1,
    Played: folder ? unplayed === 0 : state.played === 1,
    ...(percentage !== undefined && { PlayedPercentage: percentage }),
    ...(state.last_played_at !== null && {
      LastPlayedDate: isoDate(state.last_played_at),
    }),
    ...(state.stars !== null && {
      Rating: Math.min(10, state.stars * 2),
      Likes: state.stars >= 3,
    }),
    ...(folder && { UnplayedItemCount: unplayed }),
  };
}

type Hashes = Record<string, Record<string, string>>;

function addHash(hashes: Hashes, type: ImageTypeName, image: ImageRow): void {
  if (!image.blurhash) return;
  hashes[type] = { ...hashes[type], [image.tag]: image.blurhash };
}

function ownImages(data: ItemData): {
  dto: Partial<BaseItemDto>;
  hashes: Hashes;
} {
  const hashes: Hashes = {};
  const tags: Record<string, string> = {};
  const { images, item } = data;
  for (const type of ['Primary', 'Logo', 'Thumb', 'Banner'] as const) {
    const image = imagesOfType(images, type, item.type)[0];
    if (!image) continue;
    tags[type] = image.tag;
    addHash(hashes, type, image);
  }
  const backdrops = imagesOfType(images, 'Backdrop', item.type);
  for (const image of backdrops) addHash(hashes, 'Backdrop', image);
  const primary = imagesOfType(images, 'Primary', item.type)[0];
  return {
    hashes,
    dto: {
      ImageTags: tags,
      BackdropImageTags: backdrops.map((image) => image.tag),
      ...(primary?.width &&
        primary.height && {
          PrimaryImageAspectRatio: primary.width / primary.height,
        }),
    },
  };
}

/** Folgen und Staffeln zeigen Plakat, Hintergrund und Logo ihrer Serie. */
function parentImages(data: ItemData, hashes: Hashes): Partial<BaseItemDto> {
  const { series, season } = data;
  const dto: Partial<BaseItemDto> = {};
  if (series) {
    const poster = imagesOfType(series.images, 'Primary', 'series')[0];
    if (poster) {
      dto.SeriesPrimaryImageTag = poster.tag;
      addHash(hashes, 'Primary', poster);
    }
    const backdrops = imagesOfType(series.images, 'Backdrop', 'series');
    if (backdrops.length) {
      dto.ParentBackdropItemId = series.item.id;
      dto.ParentBackdropImageTags = backdrops.map((image) => image.tag);
      for (const image of backdrops) addHash(hashes, 'Backdrop', image);
    }
    const logo = imagesOfType(series.images, 'Logo', 'series')[0];
    if (logo) {
      dto.ParentLogoItemId = series.item.id;
      dto.ParentLogoImageTag = logo.tag;
      addHash(hashes, 'Logo', logo);
    }
    const thumb = imagesOfType(series.images, 'Thumb', 'series')[0];
    if (thumb) {
      dto.SeriesThumbImageTag = thumb.tag;
      dto.ParentThumbItemId = series.item.id;
      dto.ParentThumbImageTag = thumb.tag;
      addHash(hashes, 'Thumb', thumb);
    }
  }
  const parent = season ?? series;
  const primary =
    parent && imagesOfType(parent.images, 'Primary', parent.item.type)[0];
  if (parent && primary) {
    dto.ParentPrimaryImageItemId = parent.item.id;
    dto.ParentPrimaryImageTag = primary.tag;
    addHash(hashes, 'Primary', primary);
  }
  return dto;
}

/** Teil zwei und folgende hängen an der ersten Datei und sind keine Fassung. */
export function sourceFiles(files: readonly MediaFile[]): MediaFile[] {
  const first = files.filter((file) => file.part === null || file.part <= 1);
  return first.length ? first : [...files];
}

export function sourceIdOf(
  itemId: string,
  file: MediaFile,
  files: readonly MediaFile[],
): string {
  return sourceFiles(files)[0]?.id === file.id ? itemId : file.id;
}

function trickplayOf(
  data: ItemData,
): Record<string, Record<string, TrickplayInfoDto>> {
  return Object.fromEntries(
    [...(data.trickplay ?? [])].map(([sourceId, info]) => [
      sourceId,
      {
        [String(info.width)]: {
          Width: info.width,
          Height: info.height,
          TileWidth: info.columns,
          TileHeight: info.rows,
          ThumbnailCount: info.count,
          Interval: info.intervalMs,
          Bandwidth: info.bandwidth,
        },
      },
    ]),
  );
}

function mediaFields(
  data: ItemData,
  context: MapContext,
): Partial<BaseItemDto> {
  const files = sourceFiles(data.files);
  const [first] = files;
  if (!first) return { LocationType: 'Virtual' };
  const video = first.streams.find((stream) => stream.type === 'video');
  const dto: Partial<BaseItemDto> = {
    Container: jellyfinContainer(first.container),
    VideoType: 'VideoFile',
    HasSubtitles: first.streams.some((stream) => stream.type === 'subtitle'),
    IsHD: (first.width ?? 0) >= 1200 || (first.height ?? 0) >= 700,
    MediaSourceCount: files.length,
    ...(first.width && { Width: first.width }),
    ...(first.height && { Height: first.height }),
    ...(data.files.length > files.length && {
      PartCount: data.files.length - files.length + 1,
    }),
  };
  if (video?.width && video.height) {
    dto.AspectRatio = toMediaStream(video).AspectRatio ?? null;
  }
  if (wants(context, 'MediaSources')) {
    dto.MediaSources = files.map((file) =>
      toMediaSource(file, {
        id: sourceIdOf(data.item.id, file, data.files),
        defaults: defaultTracks(file, context.preferences, data.remembered),
      }),
    );
  }
  if (wants(context, 'MediaStreams')) {
    dto.MediaStreams = first.streams
      .filter((stream) => stream.type !== 'attachment')
      .map((stream) => toMediaStream(stream));
  }
  if (wants(context, 'Chapters')) {
    dto.Chapters = first.chapters.map((chapter) => ({
      StartPositionTicks: toTicks(chapter.startMs),
      Name: chapter.title,
      ImageDateModified: isoDate(0),
    }));
  }
  if (wants(context, 'Trickplay') && data.trickplay?.size) {
    dto.Trickplay = trickplayOf(data);
  }
  return dto;
}

const refs = (tags: readonly TagRow[], ...kinds: TagRow['kind'][]) =>
  tags
    .filter((tag) => kinds.includes(tag.kind))
    .map((tag) => ({ Id: tag.id, Name: tag.name }));

export function toBaseItem(data: ItemData, context: MapContext): BaseItemDto {
  const { item } = data;
  const playable =
    item.type === 'movie' ||
    item.type === 'episode' ||
    item.type === 'video' ||
    item.type === 'extra';
  const folder = !playable;
  const durationMs =
    sourceFiles(data.files)[0]?.durationMs ?? item.runtime_ms ?? undefined;
  const { dto: images, hashes } = ownImages(data);
  const parents =
    item.type === 'episode' || item.type === 'season'
      ? parentImages(data, hashes)
      : {};
  const premiere = isoDay(item.premiere_date);
  const end = isoDay(item.end_date);
  const ids = data.providerIds ?? {};
  const genres = refs(data.tags, 'genre');
  const studios = refs(data.tags, 'studio', 'network');
  const parentId =
    item.type === 'episode' || item.type === 'season' || item.type === 'extra'
      ? item.parent_id
      : item.library_id;

  return {
    Id: item.id,
    ServerId: context.serverId,
    Name: item.title,
    Type: itemKind(item),
    MediaType: playable ? 'Video' : 'Unknown',
    IsFolder: folder,
    LocationType: 'FileSystem',
    Etag: stableId(item.id, String(item.updated_at)),
    SortName: item.sort_title,
    DateCreated: isoDate(item.added_at),
    CanDelete: false,
    CanDownload: playable && context.canDownload !== false,
    ...(parentId && { ParentId: parentId }),
    ...(item.original_title && { OriginalTitle: item.original_title }),
    ...(item.overview && { Overview: item.overview }),
    Taglines: item.tagline ? [item.tagline] : [],
    ...(item.year !== null && { ProductionYear: item.year }),
    ...(premiere && { PremiereDate: premiere }),
    ...(end && { EndDate: end }),
    ...(item.rating_label && { OfficialRating: item.rating_label }),
    ...(item.score !== null && { CommunityRating: item.score }),
    ...(item.critic_score !== null && { CriticRating: item.critic_score }),
    ...(durationMs !== undefined &&
      playable && { RunTimeTicks: toTicks(durationMs) }),
    ...(item.type === 'series' &&
      item.runtime_ms !== null && {
        RunTimeTicks: toTicks(item.runtime_ms),
      }),
    ...(item.type === 'series' &&
      item.status && { Status: STATUS[item.status] ?? 'Ended' }),
    ...(item.type === 'extra' && {
      ExtraType: EXTRA_TYPES[item.extra_kind ?? 'other'],
    }),
    ...(item.type === 'episode' && {
      ...(item.number !== null && { IndexNumber: item.number }),
      ...(item.number_end !== null && { IndexNumberEnd: item.number_end }),
      ...(item.season_number !== null && {
        ParentIndexNumber: item.season_number,
      }),
      ...(item.parent_id && { SeasonId: item.parent_id }),
    }),
    ...(item.type === 'season' && {
      IndexNumber: item.number ?? item.season_number ?? 0,
    }),
    ...(item.series_id && { SeriesId: item.series_id }),
    ...(data.series && { SeriesName: data.series.item.title }),
    ...(data.season && { SeasonName: data.season.item.title }),
    ...(item.type === 'season' && { SeasonName: item.title }),
    ...(item.child_count !== null && { ChildCount: item.child_count }),
    ...(data.episodeCount !== undefined && {
      RecursiveItemCount: data.episodeCount,
    }),
    ...(folder && { DisplayPreferencesId: item.id }),
    ...(item.type === 'collection' && { CollectionType: 'boxsets' }),
    ...images,
    ...parents,
    ImageBlurHashes: hashes,
    UserData: toUserData(item.id, resumable(item, data.files), {
      ...(durationMs !== undefined && { durationMs }),
      unplayed: item.unplayed_count,
      ...(data.episodeCount !== undefined && { total: data.episodeCount }),
    }),
    ...(wants(context, 'Genres') && {
      Genres: genres.map((genre) => genre.Name),
      GenreItems: genres,
    }),
    ...(wants(context, 'Studios') && { Studios: studios }),
    ...(wants(context, 'Tags') && {
      Tags: refs(data.tags, 'keyword').map((tag) => tag.Name),
    }),
    ...(wants(context, 'People') &&
      data.credits && { People: data.credits.map(toPerson) }),
    ...(wants(context, 'ProviderIds') && { ProviderIds: providerIds(ids) }),
    ...(wants(context, 'ExternalUrls') && {
      ExternalUrls: externalUrls(item.type, ids),
    }),
    ...(wants(context, 'RemoteTrailers') && {
      RemoteTrailers: item.trailer_url
        ? [{ Url: item.trailer_url, Name: 'Trailer' }]
        : [],
    }),
    ...(wants(context, 'ProductionLocations') && {
      ProductionLocations: item.country ? [item.country] : [],
    }),
    ...(data.trailerCount !== undefined && {
      LocalTrailerCount: data.trailerCount,
    }),
    ...(data.specialCount !== undefined && {
      SpecialFeatureCount: data.specialCount,
    }),
    ...(playable ? mediaFields(data, context) : {}),
    ...(playable && { PlayAccess: 'Full' }),
  };
}

export { sourceTag };

export interface FolderInput {
  id: string;
  name: string;
  serverId: string;
  kind:
    'CollectionFolder' | 'UserView' | 'AggregateFolder' | 'Folder' | 'Playlist';
  collectionType?:
    'movies' | 'tvshows' | 'homevideos' | 'boxsets' | 'playlists';
  childCount?: number;
  image?: ImageRow;
}

/** Bibliotheken und andere Ordner, die nicht in der Titeltabelle stehen. */
export function toFolderItem(input: FolderInput): BaseItemDto {
  const { image } = input;
  return {
    Id: input.id,
    ServerId: input.serverId,
    Name: input.name,
    SortName: input.name.toLowerCase(),
    Type: input.kind,
    MediaType: 'Unknown',
    IsFolder: true,
    LocationType: 'FileSystem',
    CanDelete: false,
    CanDownload: false,
    DisplayPreferencesId: input.id,
    PlayAccess: 'Full',
    ...(input.collectionType && { CollectionType: input.collectionType }),
    ...(input.childCount !== undefined && { ChildCount: input.childCount }),
    ImageTags: image ? { Primary: image.tag } : {},
    BackdropImageTags: [],
    ImageBlurHashes: image?.blurhash
      ? { Primary: { [image.tag]: image.blurhash } }
      : {},
    ...(image?.width &&
      image.height && {
        PrimaryImageAspectRatio: image.width / image.height,
      }),
    UserData: toUserData(input.id, UNWATCHED),
  };
}

export interface NameInput {
  id: string;
  name: string;
  serverId: string;
  kind: 'Person' | 'Genre' | 'Studio' | 'Year';
  count?: number;
}

/** Personen, Genres, Studios und Jahre, wie Jellyfin sie als Titel zeigt. */
export function toNamedItem(input: NameInput): BaseItemDto {
  return {
    Id: input.id,
    ServerId: input.serverId,
    Name: input.name,
    SortName: input.name.toLowerCase(),
    Type: input.kind,
    MediaType: 'Unknown',
    IsFolder: input.kind !== 'Person',
    LocationType: 'FileSystem',
    ImageTags: {},
    BackdropImageTags: [],
    ImageBlurHashes: {},
    ...(input.count !== undefined && { ChildCount: input.count }),
    UserData: toUserData(input.id, UNWATCHED),
  };
}
