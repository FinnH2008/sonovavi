import type {
  Chapter,
  CreditKind,
  ExtraKind,
  ImageKind,
  ItemType,
  LibraryKind,
  ItemFacts,
  Rating,
  SegmentKind,
  SegmentSource,
} from './domain.js';
import type { VersionProfileId, VersionStatus } from './constants.js';

/**
 * Vertrag zwischen Server (`/api/*`) und Web-App. Zeiten sind Millisekunden,
 * Zeitpunkte Unix-Millisekunden, Farben `#rrggbb`. Farbspuren sind
 * Base64-kodierte RGB-Bytes.
 */

// Konten --------------------------------------------------------------------
export const INTRO_MODES = ['always', 'daily', 'off'] as const;
export const PREROLL_MODES = ['always', 'movies', 'off'] as const;
export const SUBTITLE_SIZES = ['small', 'normal', 'large', 'huge'] as const;
export const SUBTITLE_COLORS = ['white', 'yellow', 'green', 'cyan'] as const;
export const SUBTITLE_BACKGROUNDS = ['none', 'soft', 'solid'] as const;
export const SUBTITLE_POSITIONS = [
  'bottom',
  'raised',
  'middle',
  'top',
] as const;

export interface Preferences {
  /** Vorspann beim Öffnen der App. */
  introOnStart: (typeof INTRO_MODES)[number];
  /** Vorspann vor dem Abspielen, wie im Kino. */
  introBeforePlay: (typeof PREROLL_MODES)[number];
  introSound: boolean;
  /** Trailer aus der eigenen Mediathek vor einem Film, 0 bis 3. */
  trailersBeforeMovie: number;
  autoplayNext: boolean;
  /** Vorspann von Serien ohne Nachfrage überspringen. */
  autoSkipIntro: boolean;
  ambientLight: boolean;
  reduceMotion: boolean;
  /** Sprache in der Web-App hervorheben; der Ton wird dann umgewandelt. */
  dialogBoost: boolean;
  /** Laute und leise Titel angleichen; der Ton wird dann umgewandelt. */
  normalizeVolume: boolean;
  subtitleSize: (typeof SUBTITLE_SIZES)[number];
  subtitleColor: (typeof SUBTITLE_COLORS)[number];
  subtitleBackground: (typeof SUBTITLE_BACKGROUNDS)[number];
  subtitlePosition: (typeof SUBTITLE_POSITIONS)[number];
}

export const DEFAULT_PREFERENCES: Preferences = {
  introOnStart: 'daily',
  introBeforePlay: 'movies',
  introSound: true,
  trailersBeforeMovie: 0,
  autoplayNext: true,
  autoSkipIntro: false,
  ambientLight: true,
  reduceMotion: false,
  dialogBoost: false,
  normalizeVolume: false,
  subtitleSize: 'normal',
  subtitleColor: 'white',
  subtitleBackground: 'soft',
  subtitlePosition: 'bottom',
};

export interface ApiProfile {
  id: string;
  name: string;
  color: string;
  hasPassword: boolean;
  hasPin: boolean;
}

export type SubtitleMode = 'off' | 'smart' | 'always' | 'forced';

export interface ApiUser extends ApiProfile {
  isAdmin: boolean;
  /** Darf Dateien herunterladen; Verwalter immer. */
  canDownload: boolean;
  maxAge: number | null;
  libraryIds: string[] | null;
  /** Genres und Schlagworte, deren Titel verborgen bleiben. */
  blockedTags: string[];
  /** Titel ohne Altersfreigabe verbergen; mit Altersgrenze immer. */
  hideUnrated: boolean;
  /** Minuten am Tag; null heißt ohne Grenze. */
  dailyMinutes: number | null;
  /** Erlaubte Zeit in Minuten seit Mitternacht, nach der Uhr des Servers. */
  watchWindow: { from: number; to: number } | null;
  canWatchTogether: boolean;
  canEditPlaylists: boolean;
  /** Live-TV und Aufnahmen; Konten mit Kinderschutz erst nach Freigabe. */
  canLiveTv: boolean;
  /** Höchste Übertragungsrate in Bit je Sekunde; null heißt ohne Grenze. */
  maxBitrate: number | null;
  /** Darf auch von unterwegs zugreifen; Verwalter immer. */
  remoteAllowed: boolean;
  /** Zusätzliche Grenze für unterwegs; null heißt ohne eigene Grenze. */
  remoteBitrate: number | null;
  audioLanguage: string | null;
  subtitleLanguage: string | null;
  /** smart: Untertitel nur, wenn der Ton in einer fremden Sprache läuft. */
  subtitleMode: SubtitleMode;
  preferences: Preferences;
  /** Nur in der Kontenliste der Verwaltung. */
  totpEnabled?: boolean;
}

/** GET /api/me/totp */
export interface ApiTotpStatus {
  enabled: boolean;
  /** Noch unbenutzte Wiederherstellungscodes. */
  recoveryLeft: number;
}

/** POST /api/me/totp/setup */
export interface ApiTotpSetup {
  /** Base32, zum Abtippen. */
  secret: string;
  /** otpauth://-Adresse für Authenticator-Apps. */
  uri: string;
}

/** Nur direkt nach dem Erzeugen lesbar. */
export interface ApiRecoveryCodes {
  recoveryCodes: string[];
}

/** Rechte, die eine Einladung vorgibt; die Verwaltung gehört nie dazu. */
export type InviteRights = Partial<
  Pick<
    ApiUser,
    | 'canDownload'
    | 'maxAge'
    | 'libraryIds'
    | 'blockedTags'
    | 'hideUnrated'
    | 'dailyMinutes'
    | 'watchWindow'
    | 'canWatchTogether'
    | 'canEditPlaylists'
    | 'canLiveTv'
    | 'maxBitrate'
    | 'remoteAllowed'
    | 'remoteBitrate'
  >
>;

export interface ApiInvite {
  id: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  /** Name des entstandenen Kontos. */
  usedBy: string | null;
  rights: InviteRights;
}

/** POST /api/admin/invites: Das Token gibt es nur dieses eine Mal. */
export interface ApiInviteCreated extends ApiInvite {
  token: string;
}

/** GET /api/state */
export interface AppState {
  appName: string;
  version: string;
  serverId: string;
  setupDone: boolean;
  user: ApiUser | null;
  libraries: { id: string; name: string; kind: LibraryKind }[];
  /** Es gibt Sender und dieses Konto darf sie sehen. */
  liveTv: boolean;
}

// Titel ---------------------------------------------------------------------
export interface ApiImage {
  url: string;
  blurhash?: string;
  /** Breite geteilt durch Höhe. */
  aspect?: number;
}

export type Badge = '4K' | 'HDR' | 'Dolby Vision' | 'Atmos' | 'DTS:X' | '3D';

export interface CardItem {
  id: string;
  type: ItemType;
  title: string;
  year?: number;
  /** Bei laufenden Serien fehlt das Endjahr. */
  endYear?: number;
  runtimeMs?: number;
  seriesId?: string;
  seriesTitle?: string;
  seasonNumber?: number;
  number?: number;
  numberEnd?: number;
  tagline?: string;
  /** In Listen auf 320 Zeichen gekürzt, im Detail vollständig. */
  overview?: string;
  genres: string[];
  /** Drei prägende Farben, dunkel nach hell. */
  colors: string[];
  /** 48 Farbproben für kleine Lichtspuren. */
  light?: string;
  images: Partial<Record<ImageKind, ApiImage>>;
  badges: Badge[];
  ratingLabel?: string;
  score?: number;
  positionMs: number;
  played: boolean;
  favorite: boolean;
  /** Eigene Bewertung, 0,5 bis 5 in halben Schritten. */
  stars?: number;
  unplayedCount?: number;
  childCount?: number;
  addedAt: number;
  extraKind?: ExtraKind;
  matchState: string;
  /** Sammlung, deren Inhalt aus Regeln entsteht. */
  smart?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface Shelf {
  id: string;
  title: string;
  /** wide: Szenenbild 16:9, poster: Plakat 2:3. */
  shape: 'wide' | 'poster';
  items: CardItem[];
  /** Pfad in der Web-App, unter dem alles aus der Reihe steht. */
  href?: string;
}

/** Eine Reihe zum Ordnen und Ausblenden, auch wenn sie gerade leer ist. */
export interface HomeRow {
  id: string;
  title: string;
  hidden: boolean;
  empty: boolean;
}

/** GET /api/home */
export interface HomeData {
  hero: CardItem[];
  /** Nur die sichtbaren Reihen, in der Reihenfolge des Kontos. */
  shelves: Shelf[];
  rows: HomeRow[];
}

export const FILTER_STATUS = ['watched', 'unwatched', 'inprogress'] as const;
export const FILTER_RESOLUTIONS = ['uhd', 'fhd', 'hd', 'sd'] as const;

/**
 * Filter der Bibliothek, gespeicherte Filter und schlaue Sammlungen.
 * Alles gilt gemeinsam; mehrere Genres oder Studios: eines davon genügt.
 */
export interface FilterRules {
  status?: (typeof FILTER_STATUS)[number];
  favorite?: boolean;
  genres?: string[];
  decade?: number;
  studios?: string[];
  person?: string;
  resolution?: (typeof FILTER_RESOLUTIONS)[number];
  hdr?: boolean;
  /** Dreistelliges Sprachkürzel, etwa „ger“. */
  audio?: string;
  type?: 'movie' | 'series' | 'video';
  library?: string;
}

/** GET /api/filters/saved?page=…, POST { page, name, rules }, DELETE /:id */
export interface SavedFilter {
  id: string;
  name: string;
  rules: FilterRules;
}

/** GET /api/items — alle Angaben als Suchparameter */
export interface ItemsQuery {
  type?: 'movie' | 'series' | 'video' | 'collection' | 'episode';
  library?: string;
  /** Eine oder mehrere Kennungen, mit Komma getrennt; `studio` ebenso. */
  genre?: string;
  studio?: string;
  person?: string;
  status?: FilterRules['status'];
  resolution?: FilterRules['resolution'];
  audio?: string;
  collection?: string;
  decade?: number;
  year?: number;
  search?: string;
  sort?:
    | 'title'
    | 'added'
    | 'released'
    | 'score'
    | 'runtime'
    | 'played'
    | 'random'
    | 'light'
    | 'tempo'
    | 'hue'
    | 'position';
  desc?: boolean;
  played?: boolean;
  favorite?: boolean;
  uhd?: boolean;
  hdr?: boolean;
  limit?: number;
  offset?: number;
}

/** GET /api/filters?library=…&type=…&person=… */
export interface FilterOptions {
  genres: { id: string; name: string; count: number }[];
  decades: number[];
  ratingLabels: string[];
  /** Studios und Sender; gleiche Namen sind zusammengefasst. */
  studios: { ids: string[]; name: string }[];
  audioLanguages: string[];
  /** Die angefragte Person, sofern sichtbar. */
  person?: { id: string; name: string };
}

export interface ApiCredit {
  personId: string;
  name: string;
  kind: CreditKind;
  role?: string;
  image?: string;
}

export interface ApiTrack {
  index: number;
  language?: string;
  /** Fertig beschriftet: „Deutsch · 5.1 · Dolby Digital“. */
  label: string;
  codec: string;
  channels?: number;
  isDefault: boolean;
  isForced: boolean;
  isCommentary: boolean;
  /** Bild-Untertitel müssen ins Bild gerechnet werden. */
  isText?: boolean;
  /** Fertige WebVTT-Adresse, sofern Text. */
  url?: string;
}

export interface ApiFile {
  id: string;
  /** „Director’s Cut · 2160p“ */
  label: string;
  path?: string;
  size: number;
  container: string;
  durationMs: number;
  bitrate: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec: string;
  dynamicRange: string;
  audio: ApiTrack[];
  subtitles: ApiTrack[];
  analyzed: boolean;
  /** Nur für die Verwaltung: Abschnitte je Fassung. */
  segments?: ApiSegment[];
}

/** GET /api/items/:id/downloads: alles, was sich zu einem Titel laden lässt. */
export interface ApiDownloads {
  /** Nein bei Konten mit Zeitgrenzen: Ohne Server ließen sie sich nicht halten. */
  offline: boolean;
  /** Ein Film oder Video, bei Staffeln je Folge ein Eintrag. */
  entries: {
    id: string;
    title: string;
    number?: number;
    files: {
      id: string;
      label: string;
      size: number;
      url: string;
      subtitles: { label: string; url: string }[];
      durationMs: number;
      /** Spielt der Browser ohne den Server ab (MP4 mit H.264 und AAC). */
      playable: boolean;
      /** Textuntertitel als WebVTT, für die Wiedergabe ohne Server. */
      tracks: { label: string; language?: string; url: string }[];
    }[];
  }[];
}

/** Eine vorab umgewandelte Fassung in der Verwaltung. */
export interface ApiVersion {
  id: string;
  itemId: string;
  title: string;
  profile: VersionProfileId;
  status: VersionStatus;
  /** 0 bis 1. */
  progress: number;
  /** Belegter Platz; solange sie entsteht, die Schätzung. */
  size: number;
  error?: string;
}

/** GET /api/admin/versions */
export interface ApiVersions {
  versions: ApiVersion[];
  usedBytes: number;
  freeBytes: number;
}

/** POST /api/admin/versions */
export interface ApiVersionsQueued {
  queued: number;
  /** Schon vorhanden, schon passend oder nicht lesbar. */
  skipped: number;
}

export interface ApiSegment {
  kind: SegmentKind;
  startMs: number;
  endMs: number;
  source: SegmentSource;
}

export interface ApiTrickplay {
  /** `{n}` wird durch die Nummer des Bogens ersetzt. */
  url: string;
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  intervalMs: number;
}

export interface ApiLight {
  /** 240 Farbproben. */
  colors: string;
  brightness: number;
  warmth: number;
  saturation: number;
  tempo: number;
  tempoCurve: number[];
  words: string[];
  aspect?: number;
  stingerMs?: number;
}

export interface ItemDetail extends CardItem {
  /** Regeln einer schlauen Sammlung. */
  rules?: FilterRules;
  /** Nur für die Verwaltung. */
  sortTitle?: string;
  originalTitle?: string;
  premiereDate?: string;
  endDate?: string;
  status?: string;
  country?: string;
  language?: string;
  awards?: string;
  homepage?: string;
  trailerUrl?: string;
  genreRefs: { id: string; name: string }[];
  studios: string[];
  networks: string[];
  ratings: Rating[];
  facts?: ItemFacts;
  credits: ApiCredit[];
  files: ApiFile[];
  chapters: Chapter[];
  segments: ApiSegment[];
  lightTrack?: ApiLight;
  trickplay?: ApiTrickplay;
  seasons: CardItem[];
  extras: CardItem[];
  collections: { id: string; title: string; items: CardItem[] }[];
  /** Ähnlich nach Farbe, Helligkeit und Tempo. */
  looksLike: { item: CardItem; similarity: number }[];
  /** Ähnlich nach Genre, Besetzung und Schlagworten. */
  similar: CardItem[];
  /** Gesamtlänge bei Filmen in mehreren Teilen. */
  timelineMs?: number;
  /** Die Teile auf der gemeinsamen Zeitleiste, nur bei mehreren. */
  parts?: PlayPart[];
  /** Was „Abspielen“ startet; bei Serien die nächste Folge. */
  playTarget?: { id: string; label: string; positionMs: number };
  /** Woher jede Angabe stammt: Feld → Dienst. */
  sources: Record<string, string>;
  locked: string[];
  providerIds: Record<string, string>;
}

// Abspielen -----------------------------------------------------------------
export interface PlayCapabilities {
  h264: boolean;
  hevc: boolean;
  av1: boolean;
  vp9: boolean;
  hdr: boolean;
  aac: boolean;
  opus: boolean;
  ac3: boolean;
  eac3: boolean;
  flac: boolean;
  /** Matroska direkt im Videoelement. */
  mkv: boolean;
  maxHeight?: number;
}

/** POST /api/play/:itemId */
export interface PlayRequest {
  capabilities: PlayCapabilities;
  fileId?: string;
  audioIndex?: number;
  /** −1 schaltet Untertitel aus. */
  subtitleIndex?: number;
  /** Bei mehreren Teilen die Stelle auf der gemeinsamen Zeitleiste. */
  startMs?: number;
  /** Obergrenze in Bit je Sekunde; erzwingt bei Bedarf eine Umwandlung. */
  maxBitrate?: number;
  maxHeight?: number;
  /** Für den Chromecast: signierte Adressen statt Anmeldung. */
  cast?: boolean;
}

export interface PlayPart {
  fileId: string;
  /** Beginn auf der gemeinsamen Zeitleiste. */
  offsetMs: number;
  durationMs: number;
  trickplay?: ApiTrickplay;
}

export interface PlayTicket {
  sessionId: string;
  item: CardItem;
  file: ApiFile;
  method: 'direct' | 'remux' | 'transcode';
  /** Gründe in Klartext, warum nicht direkt abgespielt wird. */
  reasons: string[];
  url: string;
  isHls: boolean;
  mime: string;
  /** Nur beim Übertragen: signierte Adresse des Plakats. */
  image?: string;
  /** Bei mehreren Teilen die Länge des ganzen Films. */
  durationMs: number;
  /** Stelle in der gelieferten Datei. */
  startMs: number;
  /** Beginn der gelieferten Datei auf der Zeitleiste, nur bei mehreren Teilen. */
  offsetMs?: number;
  parts?: PlayPart[];
  audioIndex?: number;
  subtitleIndex?: number;
  chapters: Chapter[];
  segments: ApiSegment[];
  lightTrack?: ApiLight;
  trickplay?: ApiTrickplay;
  previous?: CardItem;
  next?: CardItem;
  /** Grenze, die hier und jetzt für das Konto gilt. */
  maxBitrate?: number;
  /** Es läuft eine vorab umgewandelte Fassung. */
  version?: VersionProfileId;
}

/** POST /api/play/session/:id/progress und …/stop */
export interface PlayProgress {
  positionMs: number;
  paused: boolean;
  audioIndex?: number;
  subtitleIndex?: number;
}

// Besonderes ----------------------------------------------------------------
/** GET /api/wall */
export interface WallItem {
  id: string;
  title: string;
  year?: number;
  runtimeMs: number;
  light: string;
  brightness: number;
  warmth: number;
  tempo: number;
  hue: number;
  score?: number;
  poster?: string;
  backdrop?: string;
}

/** GET /api/evening/field */
export interface EveningPoint {
  id: string;
  title: string;
  /** 0 dunkel bis 1 hell */
  light: number;
  /** 0 ruhig bis 1 rasant */
  pace: number;
  runtimeMs: number;
  poster?: string;
  color: string;
}

/** POST /api/evening mit EveningWish */
export interface EveningSuggestion {
  items: CardItem[];
  totalMs: number;
  spareMs: number;
  fit: number;
}

export interface QuoteResult {
  item: CardItem;
  fileId: string;
  startMs: number;
  endMs: number;
  text: string;
  language: string;
  trickplay?: ApiTrickplay;
}

/** GET /api/search?q=… */
export interface SearchResults {
  items: CardItem[];
  people: { id: string; name: string; image?: string; count: number }[];
  quotes: QuoteResult[];
}

/** GET /api/people/:id */
export interface PersonDetail {
  id: string;
  name: string;
  image?: string;
  biography?: string;
  birthday?: string;
  deathday?: string;
  birthplace?: string;
  works: { item: CardItem; kinds: CreditKind[]; role?: string }[];
}

/** GET /api/connect?from=…&to=… */
export interface ConnectionPath {
  steps: (
    | { kind: 'item'; item: CardItem }
    | { kind: 'person'; id: string; name: string; image?: string }
  )[];
}

/** GET /api/diary */
export interface DiaryEntry {
  id: string;
  item: CardItem;
  startedAt: number;
  endedAt: number;
  client: string;
  device: string;
  note?: string;
}

/** GET /api/diary/stats?year=… */
export interface DiaryStats {
  count: number;
  watchedMs: number;
  months: { month: string; count: number; watchedMs: number }[];
  genres: { name: string; count: number }[];
  people: {
    id: string;
    name: string;
    kind: string;
    count: number;
    image?: string;
  }[];
  years: number[];
}

/** Gemeinsam schauen: POST /api/rooms { itemId }, /api/rooms/:code/join … */
export interface Room {
  code: string;
  item: CardItem;
  hostId: string;
  members: { userId: string; name: string; color: string; ready: boolean }[];
  playing: boolean;
  positionMs: number;
  /** Serverzeit, zu der `positionMs` galt. */
  at: number;
}

// Verwaltung ----------------------------------------------------------------
export interface ApiLibrary {
  id: string;
  name: string;
  kind: LibraryKind;
  /** `null`: wie am Server eingestellt. */
  metadataLanguage: string | null;
  paths: string[];
  itemCount: number;
  scannedAt: number | null;
  /** Ordner, die gerade nicht lesbar sind. */
  unreachable: string[];
}

/** GET /api/admin/folders?path=… */
export interface FolderListing {
  path: string;
  parent: string | null;
  folders: { name: string; path: string }[];
  /** Zahl der Videodateien direkt in diesem Ordner und eine Ebene tiefer. */
  videoCount: number;
  photoCount?: number;
  suggestedKind: LibraryKind;
}

export interface ApiProvider {
  id: string;
  name: string;
  description: string;
  needsKey: boolean;
  hasKey: boolean;
  /** Schlüssel stammt aus der Umgebung und ist hier nicht änderbar. */
  fromEnv: boolean;
  enabled: boolean;
  kinds: ('movie' | 'series' | 'anime')[];
  provides: string[];
  signupUrl?: string;
  attribution?: string;
}

/** GET /api/admin/status */
export interface AdminStatus {
  scan: { running: boolean; libraryName?: string; done: number; total: number };
  metadata: { pending: number; unmatched: number };
  analysis: {
    running: boolean;
    enabled: boolean;
    current?: string;
    progress: number;
    done: number;
    total: number;
    failed: number;
  };
  quotes: number;
  counts: { movies: number; series: number; episodes: number; videos: number };
  storage: {
    database: number;
    images: number;
    trickplay: number;
    transcodes: number;
  };
  hwaccel: string;
  ffmpeg: string;
  playing: NowPlaying[];
}

export interface NowPlaying {
  sessionId: string;
  userId: string;
  userName: string;
  userColor: string;
  client: string;
  device: string;
  item: CardItem;
  positionMs: number;
  durationMs: number;
  paused: boolean;
  method: 'direct' | 'remux' | 'transcode';
  reasons: string[];
  /** Läuft außerhalb des Heimnetzes. */
  remote: boolean;
}

/** GET /api/admin/access: wie der Server diese Anfrage sieht. */
export interface AccessReport {
  address: string;
  /** Gegenüber der Verbindung; hinter einem Proxy dessen Adresse. */
  socketAddress: string;
  remote: boolean;
  protocol: 'http' | 'https';
  trustProxy: boolean;
  headers: { name: string; value: string }[];
  warnings: { title: string; text: string }[];
}

// Verwaltung: Verlauf aller Konten und Protokoll -------------------------------
/** Ohne die Tagebuchnotiz: Die bleibt privat. */
export interface HistoryEntry {
  id: string;
  userId: string;
  userName: string;
  userColor: string;
  itemId: string;
  title: string;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  startedAt: number;
  endedAt: number;
  watchedMs: number;
  completed: boolean;
  client: string;
  device: string;
  method: NowPlaying['method'];
}

export interface HistoryStats {
  plays: number;
  watchedMs: number;
  accounts: {
    userId: string;
    name: string;
    color: string;
    plays: number;
    watchedMs: number;
  }[];
  /** Serien zählen als ein Titel. */
  titles: { id: string; title: string; plays: number; watchedMs: number }[];
  /** Nur Tage mit Wiedergaben, `day` als JJJJ-MM-TT. */
  days: { day: string; plays: number; watchedMs: number }[];
}

export const LOG_LEVELS = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  id: number;
  time: number;
  level: LogLevel;
  message: string;
  /** Übrige Angaben als JSON; Geheimnisse sind geschwärzt. */
  details?: string;
}

export interface MatchCandidate {
  provider: string;
  providerId: string;
  title: string;
  originalTitle?: string;
  year?: number;
  overview?: string;
  poster?: string;
  /** 0 bis 1 */
  confidence: number;
}

export interface ArtworkCandidate {
  provider: string;
  kind: ImageKind;
  url: string;
  previewUrl: string;
  width?: number;
  height?: number;
  language?: string;
  score?: number;
}

/** GET /api/devices */
export interface ApiDevice {
  id: string;
  client: string;
  deviceName: string;
  appVersion: string;
  userName: string;
  createdAt: number;
  lastSeenAt: number;
  isCurrent: boolean;
}

/** GET /api/events (Server-Sent Events), Feld `data` als JSON */
export type ServerEvent =
  | {
      type: 'scan';
      running: boolean;
      libraryId?: string;
      done: number;
      total: number;
    }
  | { type: 'library'; itemIds: string[]; removedIds: string[] }
  | { type: 'analysis'; itemId: string; progress: number; finished: boolean }
  | { type: 'userdata'; userId: string; itemIds: string[] }
  | { type: 'playing' }
  /** Die Verwaltung hat diese Wiedergabe beendet. */
  | { type: 'stopped'; userId: string; sessionId: string; message?: string }
  | { type: 'room'; code: string; room: Room | null; by?: string }
  | { type: 'reaction'; code: string; emoji: string; by: string };

/** Fehlerantworten: Status ≥ 400 mit diesem Körper. */
export interface ApiErrorBody {
  error: { code: string; message: string };
}

/*
 * Wiedergabelisten gehören je einem Konto.
 *   GET    /api/playlists                        → PlaylistSummary[]
 *   POST   /api/playlists { name, itemIds? }     → PlaylistSummary
 *   GET    /api/playlists/:id                    → PlaylistDetail
 *   PATCH  /api/playlists/:id { name?, order? }  → PlaylistDetail   (order: alle entryId in neuer Folge)
 *   DELETE /api/playlists/:id                    → 204
 *   POST   /api/playlists/:id/entries { itemIds } → PlaylistDetail  (Serien, Staffeln, Sammlungen werden zu ihren Titeln)
 *   DELETE /api/playlists/:id/entries/:entryId   → PlaylistDetail
 */
export interface PlaylistSummary {
  id: string;
  name: string;
  count: number;
  runtimeMs: number;
  /** Die ersten vier Titel, für das Titelbild der Liste. */
  covers: CardItem[];
}

export interface PlaylistDetail {
  id: string;
  name: string;
  runtimeMs: number;
  entries: { entryId: string; item: CardItem }[];
}

/*
 * Medienverwaltung, nur für die Verwaltung.
 *   GET  /api/admin/media?view=all|duplicates|missing|unmatched&q=&library=&sort=&offset=&limit= → MediaPage
 *   POST /api/admin/media/bulk  { itemIds, patch: MediaBulkPatch }                  → { changed }
 *   POST /api/admin/media/merge { itemIds, into }     (Fassungen zusammenlegen)     → 204
 *   POST /api/admin/media/split { fileId }            (Fassung abtrennen)           → { itemId }
 *   POST /api/admin/media/rename/preview { fileIds }                                → RenamePlan[]
 *   POST /api/admin/media/rename { plans: RenamePlan[] }                            → FileResult[]
 *   POST /api/admin/media/trash  { fileIds }                                        → FileResult[]
 *   GET  /api/admin/media/trash                                                     → TrashEntry[]
 *   POST /api/admin/media/trash/restore { ids }  /  DELETE /api/admin/media/trash { ids? } (endgültig)
 *   PUT  /api/admin/media/upload?library=&root=&path=   (Rohdaten, gestreamt)       → { path }
 */
export interface MediaFileRow {
  fileId: string;
  itemId: string;
  title: string;
  kind: 'movie' | 'episode' | 'video';
  libraryId: string;
  path: string;
  size: number;
  width?: number;
  height?: number;
  videoCodec?: string;
  hdr?: string;
  durationMs?: number;
  missing: boolean;
  /** false, wenn der Ordner nur lesend eingehängt ist. */
  writable: boolean;
}

export interface MediaPage {
  rows: MediaFileRow[];
  total: number;
  totalSize: number;
  /** Ordner je Bibliothek, mit der Angabe, ob hochgeladen werden kann. */
  roots: { libraryId: string; path: string; writable: boolean }[];
}

export interface MediaBulkPatch {
  addGenres?: string[];
  removeGenres?: string[];
  ratingLabel?: string;
  studios?: string[];
  watched?: boolean;
}

export interface RenamePlan {
  fileId: string;
  from: string;
  to: string;
  /** Warum diese Datei nicht umbenannt werden kann. */
  problem?: string;
}

export interface FileResult {
  fileId: string;
  ok: boolean;
  message?: string;
}

export interface TrashEntry {
  id: string;
  originalPath: string;
  size: number;
  deletedAt: string;
}

// Verwaltung: Aufgaben und Sicherungen ----------------------------------------
export const TASK_IDS = [
  'scan',
  'analysis',
  'metadata',
  'cleanup',
  'backup',
] as const;
export type TaskId = (typeof TASK_IDS)[number];

/** Uhrzeiten gelten in der Zeitzone des Servers. `weekday`: 0 ist Sonntag. */
export type TaskSchedule =
  | { mode: 'off' }
  | { mode: 'interval'; minutes: number }
  | { mode: 'daily'; time: string; weekday: number | null };

/** Darf über Mitternacht reichen, etwa 23:00 bis 06:00. */
export interface TimeWindow {
  from: string;
  to: string;
}

export interface TaskRun {
  at: number;
  durationMs: number;
  ok: boolean;
  message: string;
}

export interface ApiTask {
  id: TaskId;
  running: boolean;
  /** Fehlt, wenn die Aufgabe laufen kann; sonst der Grund. */
  unavailable?: string;
  /** Bei der Analyse fehlt der Zeitplan: Sie hat ein Zeitfenster. */
  schedule?: TaskSchedule;
  window?: TimeWindow | null;
  /** Sicherung: so viele automatische bleiben liegen. */
  keep?: number;
  /** Aufräumen: Papierkorb nach so vielen Tagen leeren, 0 heißt nie. */
  trashDays?: number;
  lastRun: TaskRun | null;
  nextRunAt: number | null;
}

export interface ApiTasks {
  timeZone: string;
  tasks: ApiTask[];
}

export type BackupKind = 'auto' | 'manual' | 'upload' | 'safety';

export interface ApiBackup {
  name: string;
  kind: BackupKind;
  size: number;
  createdAt: number;
}

export interface ApiBackups {
  backups: ApiBackup[];
  /** Wird beim nächsten Start des Servers eingespielt. */
  pending: { name: string; requestedAt: number } | null;
  uploadLimit: number;
}

// Schnittstellen für Werkzeuge ------------------------------------------------
/*
 * Nur die Verwaltung, und nur mit eigener Anmeldung, nicht mit Schlüssel.
 *   GET    /api/admin/api-keys                  → ApiKey[]
 *   POST   /api/admin/api-keys { name, scope }  → ApiKeyCreated
 *   DELETE /api/admin/api-keys/:id              → { ok }
 *   GET    /api/admin/webhooks                  → ApiWebhook[]
 *   POST   /api/admin/webhooks WebhookInput     → ApiWebhook
 *   PATCH  /api/admin/webhooks/:id Partial      → ApiWebhook
 *   DELETE /api/admin/webhooks/:id              → { ok }
 *   POST   /api/admin/webhooks/:id/test         → WebhookResult
 */
export const API_KEY_SCOPES = ['read', 'full'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export interface ApiKey {
  id: string;
  name: string;
  /** Anfang des Schlüssels zum Wiedererkennen. */
  prefix: string;
  scope: ApiKeyScope;
  /** Das Konto, als das der Schlüssel handelt. */
  userName: string;
  createdAt: number;
  lastUsedAt: number | null;
}

/** `token` gibt es nur in dieser einen Antwort. */
export interface ApiKeyCreated extends ApiKey {
  token: string;
}

export const WEBHOOK_EVENTS = [
  'item.added',
  'playback.start',
  'playback.stop',
  'scan.finished',
  'backup.failed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookInput {
  name: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  /** Zum Signieren; `null` entfernt es, weggelassen bleibt es. */
  secret?: string | null;
}

export interface ApiWebhook {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  hasSecret: boolean;
  last: { at: number; ok: boolean; message: string } | null;
}

export interface WebhookResult {
  ok: boolean;
  message: string;
}

// Hinweise auf neue Folgen ----------------------------------------------------
/*
 *   GET    /api/notices            → ApiNotices
 *   POST   /api/notices/read       → { ok }
 *   DELETE /api/notices            → { ok }
 *   DELETE /api/notices/:seriesId  → { ok }
 */
export interface ApiNotice {
  series: CardItem;
  /** Ungesehene neue Folgen, in Reihenfolge der Serie. */
  episodes: CardItem[];
  unread: boolean;
  createdAt: number;
}

export interface ApiNotices {
  /** Serien mit Ungelesenem. */
  unread: number;
  items: ApiNotice[];
}

// Stand übernehmen aus Jellyfin oder Plex -------------------------------------
/*
 * Nur für die Verwaltung. Der Zugang gilt nur für den einen Aufruf.
 *   POST /api/admin/transfer/users   TransferSource   → { users: TransferUser[] }
 *   POST /api/admin/transfer/preview TransferRequest  → TransferReport (ändert nichts)
 *   POST /api/admin/transfer/apply   TransferRequest  → TransferReport
 */
export const TRANSFER_KINDS = ['jellyfin', 'plex'] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

export interface TransferSource {
  kind: TransferKind;
  url: string;
  /** Jellyfin: API-Schlüssel, Plex: X-Plex-Token. */
  token: string;
}

export interface TransferUser {
  id: string;
  name: string;
  /** Plex: Von anderen Konten gibt es nur den Verlauf, also „Gesehen“. */
  historyOnly?: boolean;
}

export interface TransferRequest extends TransferSource {
  mapping: { sourceId: string; userId: string }[];
  playlists: boolean;
  /** Nur Plex: Die Merkliste liegt bei plex.tv, dorthin geht dann das Token. */
  watchlist: boolean;
}

export interface TransferCounts {
  userId: string;
  userName: string;
  watched: number;
  resume: number;
  ratings: number;
  favorites: number;
  /** Titel, bei denen sich etwas ändert. */
  changed: number;
  /** Titel, deren Stand hier schon so oder neuer ist. */
  unchanged: number;
  playlists: number;
  playlistEntries: number;
}

export interface TransferReport {
  applied: boolean;
  accounts: TransferCounts[];
  unmatchedTotal: number;
  /** Höchstens die ersten 500. */
  unmatched: string[];
  warnings: string[];
}

// Live-TV -------------------------------------------------------------------
export type LiveSourceKind = 'm3u' | 'hdhomerun';

/** Nur für die Verwaltung: Adressen können Zugangsdaten enthalten. */
export interface ApiLiveSource {
  id: string;
  name: string;
  kind: LiveSourceKind;
  url: string;
  guideUrl: string | null;
  /** Gleichzeitige Verbindungen: Wiedergaben und Aufnahmen zusammen. */
  tuners: number;
  channels: number;
  refreshedAt: number | null;
  error: string | null;
}

export interface ApiLiveSetup {
  sources: ApiLiveSource[];
  recordingsDir: string;
}

export interface ApiProgram {
  title: string;
  subtitle?: string;
  description?: string;
  startMs: number;
  endMs: number;
}

export interface ApiChannel {
  id: string;
  name: string;
  number: string | null;
  logo: string | null;
  group: string | null;
  now?: ApiProgram;
  next?: ApiProgram;
}

export interface ApiGuide {
  fromMs: number;
  toMs: number;
  /** Alle Sender, auch die außerhalb dieser Seite. */
  total: number;
  channels: (Omit<ApiChannel, 'now' | 'next'> & { programs: ApiProgram[] })[];
}

export type RecordingStatus =
  'scheduled' | 'recording' | 'done' | 'failed' | 'cancelled';

export interface ApiRecording {
  id: string;
  channelId: string | null;
  channelName: string;
  title: string;
  subtitle: string | null;
  startMs: number;
  endMs: number;
  status: RecordingStatus;
  /** Zu dieser Zeit sind alle Tuner schon für frühere Aufträge verplant. */
  conflict: boolean;
  error: string | null;
  fromRule: boolean;
  /** Darf dieses Konto den Auftrag ändern? */
  mine: boolean;
}

export interface ApiRecordingRule {
  id: string;
  title: string;
  /** null: auf jedem Sender. */
  channelName: string | null;
  mine: boolean;
}

export interface ApiRecordings {
  recordings: ApiRecording[];
  rules: ApiRecordingRule[];
}

export interface ApiLiveTicket {
  url: string;
}

// Fotos --------------------------------------------------------------------------
export interface ApiPhoto {
  id: string;
  name: string;
  /** Ordner unterhalb der Bibliothek, leer für die Wurzel. */
  album: string;
  /** Uhrzeit der Aufnahme, gerechnet wie UTC: immer in UTC anzeigen. */
  takenAt: number;
  width: number;
  height: number;
  thumb: string;
  preview: string;
  camera?: string;
  /** Nur für Verwaltende, wie auch `location`. */
  original?: string;
  location?: { latitude: number; longitude: number };
}

export interface ApiPhotoPage {
  total: number;
  items: ApiPhoto[];
}

export interface ApiPhotoAlbum {
  name: string;
  folder: string;
  /** Samt Unteralben. */
  count: number;
  cover: string;
}

export interface ApiPhotoAlbums extends ApiPhotoPage {
  folder: string;
  albums: ApiPhotoAlbum[];
}
