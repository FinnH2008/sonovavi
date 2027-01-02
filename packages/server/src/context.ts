import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import type {
  AdminStatus,
  ApiKeyScope,
  WebhookEvent,
  WebhookResult,
  ApiBackup,
  ApiBackups,
  ApiTask,
  BackupKind,
  TaskId,
  TaskSchedule,
  TimeWindow,
  AppConfig,
  ArtworkCandidate,
  ImageKind,
  LogEntry,
  LogLevel,
  MatchCandidate,
  ServerEvent,
} from '@sonovavi/core';
import type {
  ImageRow,
  ItemRow,
  MediaFile,
  SessionRow,
  Store,
  UserRow,
  Viewer,
  WebhookRow,
} from '@sonovavi/db';
import type { Tools } from '@sonovavi/media';
import type { Limits } from './limits.js';
import type { LiveTvService } from './livetv/service.js';
import type { VersionService } from './versions/service.js';

/** Alles, was Routen und Dienste gemeinsam brauchen. */
export interface AppContext {
  config: AppConfig;
  store: Store;
  tools: Tools;
  log: FastifyBaseLogger;
  serverId: string;
  paths: DataPaths;
  events: EventHub;
  auth: AuthService;
  limits: Limits;
  images: ImageService;
  library: LibraryService;
  playback: PlaybackService;
  live: LiveSessions;
  logs: LogBuffer;
  backups: BackupService;
  tasks: TaskService;
  webhooks: WebhookService;
  versions: VersionService;
  liveTv: LiveTvService;
}

/** Meldungen an fremde Dienste. Nichts davon hält den Aufrufer auf. */
export interface WebhookService {
  emit(event: WebhookEvent, data: Record<string, unknown>): void;
  /** Ein Versuch, dessen Ergebnis abgewartet wird. */
  test(hook: WebhookRow): Promise<WebhookResult>;
  /** Wartet, bis nichts mehr unterwegs ist. */
  idle(): Promise<void>;
  stop(): void;
}

export interface BackupService {
  uploadLimit: number;
  /** Neueste zuerst. */
  list(): Promise<ApiBackup[]>;
  /** `keep` entfernt danach die ältesten derselben Art. */
  create(kind: BackupKind, keep?: number): Promise<ApiBackup>;
  file(name: string): Promise<{ path: string; size: number }>;
  remove(name: string): Promise<void>;
  upload(body: Readable, length: number | undefined): Promise<ApiBackup>;
  /** Merkt eine geprüfte Sicherung für den nächsten Start vor. */
  stage(name: string): Promise<void>;
  cancel(): Promise<void>;
  pending(): Promise<ApiBackups['pending']>;
  /** Liegengebliebene Teildateien. */
  removeStale(): Promise<void>;
}

/** Wann die Analyse arbeiten darf und was sie dabei geschafft hat. */
export interface AnalysisHooks {
  mayRun(): boolean;
  before(): void;
  after(ok: boolean): void;
  /** Nichts mehr zu tun oder Zeitfenster zu Ende. */
  idle(): void;
}

export interface TaskSettings {
  schedule?: TaskSchedule | undefined;
  window?: TimeWindow | null | undefined;
  keep?: number | undefined;
  trashDays?: number | undefined;
}

export interface TaskService {
  readonly analysis: AnalysisHooks;
  start(): void;
  /** Startet nichts Neues mehr. */
  stop(): void;
  /** Wartet auf laufende Aufgaben. */
  idle(): Promise<void>;
  /** Startet, was fällig ist. */
  tick(): void;
  list(): ApiTask[];
  configure(id: TaskId, settings: TaskSettings): void;
  /** Läuft im Hintergrund; das Versprechen endet nie mit einem Fehler. */
  run(id: TaskId): Promise<void>;
}

/** Die letzten Meldungen des Servers, geschwärzt und in der Menge begrenzt. */
export interface LogBuffer {
  /** Ziel für pino: eine Zeile je Meldung. */
  write(line: string): void;
  /** Neueste zuerst. */
  entries(minimum: LogLevel, limit?: number): LogEntry[];
}

export interface DataPaths {
  database: string;
  images: string;
  imageCache: string;
  /** Vorschauen der Fotos. */
  photos: string;
  trickplay: string;
  transcodes: string;
  /** Vorab umgewandelte Fassungen. */
  versions: string;
  /** Arbeitsordner der laufenden Live-Wiedergaben. */
  live: string;
  /** Vorgabe für Aufnahmen; die Verwaltung kann einen anderen wählen. */
  recordings: string;
  /** Mitgelieferter Vorspann: intro.mp4 und intro.webm. */
  intro: string;
  web: string;
}

export interface EventHub {
  emit(event: ServerEvent): void;
  on(listener: (event: ServerEvent) => void): () => void;
}

// Anmeldung -------------------------------------------------------------------
export interface Identity {
  user: UserRow;
  session: SessionRow;
  viewer: Viewer;
  /** Gesetzt, wenn statt einer Anmeldung ein API-Schlüssel benutzt wird. */
  apiKey?: { id: string; scope: ApiKeyScope };
}

export interface NewSession {
  userId: string;
  kind: 'web' | 'jellyfin';
  client: string;
  deviceName: string;
  deviceId: string;
  appVersion: string;
  ip: string | null;
}

export interface AuthService {
  hashSecret(secret: string): Promise<string>;
  verifySecret(secret: string, hash: string): Promise<boolean>;
  /**
   * Prüft Name und Passwort mit Sperre nach zu vielen Fehlversuchen (je
   * Adresse und Konto). Konten nur mit PIN verlangen diese, Konten ohne
   * beides nehmen ein leeres Passwort an. Mit zweitem Faktor braucht es
   * zusätzlich `code`, sonst TotpRequiredError.
   */
  login(
    name: string,
    password: string,
    ip: string,
    code?: string,
  ): Promise<UserRow>;
  hasSecondFactor(userId: string): boolean;
  /**
   * Prüft und verbraucht einen Code (App oder Wiederherstellung), mit Sperre
   * je Konto. Ohne eingeschalteten zweiten Faktor passiert nichts.
   */
  secondFactor(userId: string, code: string | undefined): void;
  createSession(input: NewSession): { token: string; session: SessionRow };
  /** Löst ein Token auf und aktualisiert „zuletzt gesehen“ höchstens je Minute. */
  resolve(token: string, ip: string | null): Identity | undefined;
  viewerOf(user: UserRow): Viewer;
  /** Wirft, wenn dieses Konto nicht von unterwegs zugreifen darf. */
  admit(user: UserRow, request: FastifyRequest): void;
  /** Wirft, wenn ein Schlüssel diese Anfrage nicht stellen darf. */
  checkKey(identity: Identity, request: FastifyRequest): void;
  /** Neuer Schlüssel; gespeichert wird nur sein Hash. */
  newApiKey(): { token: string; hash: string; prefix: string };
  /** Web: Cookie. Wirft AuthError ohne gültige Anmeldung. */
  requireUser(request: FastifyRequest): Identity;
  requireAdmin(request: FastifyRequest): Identity;
  setCookie(reply: FastifyReply, token: string, request: FastifyRequest): void;
  clearCookie(reply: FastifyReply): void;
  quickConnect: QuickConnectService;
}

export interface QuickConnectRequest {
  secret: string;
  code: string;
  client: string;
  deviceName: string;
  deviceId: string;
  appVersion: string;
  createdAt: number;
  userId?: string;
}

/** Sechsstelliger Code vom Fernseher, bestätigt in der Web-App. */
export interface QuickConnectService {
  initiate(
    input: Pick<
      QuickConnectRequest,
      'client' | 'deviceName' | 'deviceId' | 'appVersion'
    >,
  ): QuickConnectRequest;
  bySecret(secret: string): QuickConnectRequest | undefined;
  /** Wartende Anfrage zum Code; Fehlversuche zählen. */
  pending(code: string, userId: string): QuickConnectRequest | undefined;
  /** Verwirft bestätigte, noch nicht eingelöste Anfragen eines Kontos. */
  forget(userId: string): void;
  /** Liefert die bestätigte Anfrage oder undefined, wenn der Code nicht passt. */
  authorize(code: string, userId: string): QuickConnectRequest | undefined;
  /** Einmaliger Tausch gegen eine Anmeldung; danach ist das Geheimnis verbraucht. */
  redeem(secret: string): QuickConnectRequest | undefined;
}

// Bilder ------------------------------------------------------------------------
export interface ImageRequest {
  width?: number;
  height?: number;
  /** cover: füllt und schneidet, inside: passt hinein. Standard inside. */
  fit?: 'cover' | 'inside';
  quality?: number;
  format?: 'jpeg' | 'webp' | 'png';
}

export interface ImageService {
  /** Holt oder kopiert ein Bild in den Speicher, misst es und trägt es ein. */
  import(
    itemId: string,
    kind: ImageKind,
    source: { url: string; provider: string },
    position?: number,
  ): Promise<ImageRow | undefined>;
  importBuffer(
    itemId: string,
    kind: ImageKind,
    data: Buffer,
    provider: string,
    position?: number,
  ): Promise<ImageRow>;
  /** Pfad zur passenden, zwischengespeicherten Größe. */
  render(
    sourcePath: string,
    tag: string,
    request: ImageRequest,
  ): Promise<{ path: string; mime: string }>;
  /** Lädt das Bild einer Person bei Bedarf und liefert den Pfad. */
  personImage(personId: string): Promise<string | undefined>;
  /**
   * Zeichnet aus Titel und Lichtspur ein Plakat, wenn kein Dienst eines hat,
   * und nimmt ein Szenenbild aus dem Film als Hintergrund.
   */
  generateMissing(itemId: string): Promise<void>;
  /** Liest prägende Farben des Titels neu ein (`items.colors`). */
  updateColors(itemId: string): Promise<void>;
  /** Verkleinert den Bildspeicher auf sein Höchstmaß. */
  prune(): Promise<void>;
}

// Mediathek -----------------------------------------------------------------------
export interface LibraryService {
  start(): void;
  stop(): Promise<void>;
  /** Ohne Kennung werden alle Bibliotheken eingelesen. */
  scan(libraryId?: string): Promise<void>;
  /** Metadaten neu holen; `replaceImages` ersetzt auch gewählte Bilder. */
  refresh(itemId: string, options?: { replaceImages?: boolean }): Promise<void>;
  /** Holt die Angaben aller Filme und Serien im Hintergrund neu. */
  /** Ohne Bibliothek: alles. */
  refreshAll(libraryId?: string): void;
  searchMatches(
    itemId: string,
    query?: { title?: string; year?: number },
  ): Promise<MatchCandidate[]>;
  applyMatch(
    itemId: string,
    match: { provider: string; providerId: string },
  ): Promise<void>;
  searchArtwork(itemId: string): Promise<ArtworkCandidate[]>;
  refreshPerson(personId: string): Promise<void>;
  /** Datei in der Warteschlange der Analyse nach vorn holen. */
  prioritizeAnalysis(fileId: string): void;
  reanalyze(itemId: string): void;
  /** Nach Arbeit schauen, etwa wenn das Zeitfenster übergangen wird. */
  wakeAnalysis(): void;
  providerKeys(): Record<string, string>;
  status(): Pick<AdminStatus, 'scan' | 'metadata' | 'analysis'>;
}

// Wiedergabe -------------------------------------------------------------------------
export interface VideoPlan {
  mode: 'copy' | 'encode';
  codec?: 'h264' | 'hevc' | 'vp9';
  maxHeight?: number;
  bitrate?: number;
  /** Untertitelspur, die ins Bild gerechnet wird. */
  burnSubtitleIndex?: number;
  tonemap?: boolean;
}

export interface AudioPlan {
  mode: 'copy' | 'encode' | 'none';
  codec?: 'aac' | 'opus' | 'ac3';
  channels?: number;
  bitrate?: number;
  dialog?: boolean;
  normalize?: boolean;
}

export interface HlsPlan {
  file: MediaFile;
  audioIndex?: number;
  video: VideoPlan;
  audio: AudioPlan;
  segmentType: 'ts' | 'mp4';
}

export interface HlsSession {
  id: string;
  plan: HlsPlan;
  /** Vollständige VOD-Abspielliste; `prefix` steht vor jedem Segmentnamen. */
  playlist(prefix?: string, query?: string): string;
  /** Wartet, bis das Segment fertig ist, und startet ffmpeg bei Sprüngen neu. */
  segment(name: string): Promise<string>;
  /** Codec-Angabe für die Master-Liste, etwa `avc1.640028,mp4a.40.2`. */
  codecs(): string;
  bandwidth(): number;
  touch(): void;
  stop(): Promise<void>;
}

export interface ProgressReport {
  identity: Identity;
  item: ItemRow;
  file: MediaFile;
  /** Kennung der laufenden Vorstellung, frei wählbar durch den Client. */
  playSessionId: string;
  event: 'start' | 'progress' | 'stop';
  positionMs: number;
  paused: boolean;
  method: 'direct' | 'remux' | 'transcode';
  reasons?: string[];
  audioIndex?: number;
  subtitleIndex?: number;
  /** Gemeldet von außerhalb des Heimnetzes. */
  remote?: boolean;
}

export interface NowPlayingEntry {
  playSessionId: string;
  identity: Identity;
  item: ItemRow;
  file: MediaFile;
  startedAt: number;
  updatedAt: number;
  watchedMs: number;
  /** Bei mehreren Teilen auf der gemeinsamen Zeitleiste. */
  positionMs: number;
  durationMs: number;
  /** Beginn der laufenden Datei auf der Zeitleiste. */
  offsetMs: number;
  paused: boolean;
  method: ProgressReport['method'];
  remote: boolean;
  reasons: string[];
  audioIndex?: number;
  subtitleIndex?: number;
}

export interface PlaybackService {
  /** Findet Datei zu Titel; `sourceId` ist Datei- oder Titelkennung. */
  resolve(
    itemId: string,
    sourceId?: string,
  ): { item: ItemRow; file: MediaFile } | undefined;
  /** Gleicher Schlüssel liefert dieselbe laufende Umwandlung. */
  openHls(key: string, plan: HlsPlan): Promise<HlsSession>;
  getHls(id: string): HlsSession | undefined;
  closeHls(id: string): Promise<void>;
  report(input: ProgressReport): void;
  nowPlaying(): NowPlayingEntry[];
  /** Beendet eine laufende Wiedergabe; undefined, wenn es sie nicht gibt. */
  terminate(
    userId: string,
    playSessionId: string,
    message?: string,
  ): NowPlayingEntry | undefined;
  /** Kopieren geht nur mit bekannten Schlüsselbildern. */
  canCopyVideo(fileId: string): boolean;
  encoderName(): string;
  /** HEVC ist eingeschaltet und der Rechner kann es erzeugen. */
  hevcOutput(): Promise<boolean>;
  stop(): Promise<void>;
}

// Offene Verbindungen der Jellyfin-Apps ---------------------------------------------
export interface LiveSessions {
  /** Sendet eine Nachricht an alle Verbindungen dieser Sitzung. */
  send(
    sessionId: string,
    message: { MessageType: string; Data?: unknown },
  ): boolean;
  isConnected(sessionId: string): boolean;
  capabilities(sessionId: string): Record<string, unknown> | undefined;
  setCapabilities(sessionId: string, value: Record<string, unknown>): void;
}
