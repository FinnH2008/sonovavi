import type {
  Chapter,
  CreditKind,
  ExtraKind,
  ImageKind,
  ItemType,
  LibraryKind,
  MediaStreamInfo,
  SegmentKind,
  SegmentSource,
} from '@sonovavi/core';

export interface UserRow {
  id: string;
  name: string;
  password_hash: string | null;
  pin_hash: string | null;
  is_admin: number;
  is_hidden: number;
  color: string;
  max_age: number | null;
  library_ids: string | null;
  audio_language: string | null;
  subtitle_language: string | null;
  subtitle_mode: string;
  jellyfin_config: string;
  preferences: string;
  can_download: number;
  blocked_tags: string | null;
  hide_unrated: number;
  daily_minutes: number | null;
  window_from: number | null;
  window_to: number | null;
  can_watch_together: number;
  can_playlists: number;
  /** null: folgt dem Kinderschutz. */
  can_livetv: number | null;
  max_bitrate: number | null;
  remote_allowed: number;
  remote_bitrate: number | null;
  created_at: number;
  last_login_at: number | null;
  last_seen_at: number | null;
}

export interface SessionRow {
  token_hash: string;
  id: string;
  user_id: string;
  kind: string;
  client: string;
  device_name: string;
  device_id: string;
  app_version: string;
  created_at: number;
  last_seen_at: number;
  remote_ip: string | null;
}

export interface Library {
  id: string;
  name: string;
  kind: LibraryKind;
  paths: string[];
  position: number;
  /** Sprache der Angaben; `null` heißt wie am Server. */
  metadataLanguage: string | null;
  createdAt: number;
  scannedAt: number | null;
}

export interface ItemRow {
  id: string;
  library_id: string | null;
  type: ItemType;
  parent_id: string | null;
  series_id: string | null;
  scan_key: string | null;
  title: string;
  sort_title: string;
  original_title: string | null;
  tagline: string | null;
  overview: string | null;
  year: number | null;
  premiere_date: string | null;
  end_date: string | null;
  status: string | null;
  runtime_ms: number | null;
  number: number | null;
  number_end: number | null;
  season_number: number | null;
  rating_label: string | null;
  rating_age: number | null;
  score: number | null;
  critic_score: number | null;
  language: string | null;
  country: string | null;
  awards: string | null;
  facts: string | null;
  homepage: string | null;
  trailer_url: string | null;
  extra_kind: ExtraKind | null;
  colors: string | null;
  match_state: MatchState;
  match_score: number | null;
  locked: string;
  sources: string;
  added_at: number;
  updated_at: number;
  refreshed_at: number | null;
  /** Nur schlaue Sammlungen: die Regeln als JSON. */
  rules: string | null;
}

export type MatchState =
  'pending' | 'matched' | 'unmatched' | 'manual' | 'none';

/** Item mit den Angaben der angemeldeten Person und der Serie dazu. */
export interface ListedItem extends ItemRow {
  position_ms: number;
  played: number;
  play_count: number;
  last_played_at: number | null;
  favorite: number;
  stars: number | null;
  series_title: string | null;
  /** Nur bei Serien und Staffeln: noch nicht gesehene Folgen. */
  unplayed_count: number | null;
  child_count: number | null;
}

export interface MediaFile {
  id: string;
  itemId: string;
  path: string;
  size: number;
  mtimeMs: number;
  position: number;
  part: number | null;
  edition: string | null;
  quality: string | null;
  container: string;
  durationMs: number;
  bitrate: number;
  width: number | null;
  height: number | null;
  dynamicRange: string | null;
  streams: MediaStreamInfo[];
  chapters: Chapter[];
  probedAt: number | null;
  analyzedAt: number | null;
  analysisError: string | null;
  missingSince: number | null;
  addedAt: number;
  /** Gesetzt, solange die Datei im Papierkorb liegt. */
  trashedAt?: number | null;
  /** Von Hand zugeordnet. */
  pinned?: boolean;
}

export interface TrickplayInfo {
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  intervalMs: number;
  bandwidth: number;
}

export interface LightRow {
  file_id: string;
  colors: Buffer;
  samples: number;
  brightness: number;
  warmth: number;
  saturation: number;
  tempo: number;
  tempo_curve: string;
  hue: number;
  vector: string;
  stinger_ms: number | null;
  aspect: number | null;
  keyframes: Buffer | null;
  trickplay: string | null;
}

export interface SegmentRow {
  file_id: string;
  kind: SegmentKind;
  start_ms: number;
  end_ms: number;
  source: SegmentSource;
}

export interface ImageRow {
  id: string;
  item_id: string;
  kind: ImageKind;
  position: number;
  source: string;
  path: string;
  width: number | null;
  height: number | null;
  blurhash: string | null;
  tag: string;
}

export interface PersonRow {
  id: string;
  name: string;
  image_url: string | null;
  image_path: string | null;
  biography: string | null;
  birthday: string | null;
  deathday: string | null;
  birthplace: string | null;
  tmdb_id: string | null;
  refreshed_at: number | null;
}

export interface CreditRow {
  person_id: string;
  name: string;
  kind: CreditKind;
  role: string;
  position: number;
  image_url: string | null;
  image_path: string | null;
}

export type TagKind = 'genre' | 'studio' | 'network' | 'keyword';

export interface TagRow {
  id: string;
  kind: TagKind;
  name: string;
}

export interface PlayRow {
  id: string;
  user_id: string;
  item_id: string;
  started_at: number;
  ended_at: number;
  watched_ms: number;
  completed: number;
  client: string;
  device: string;
  method: string;
  note: string | null;
}

export interface PlaylistRow {
  id: string;
  user_id: string;
  name: string;
  created_at: number;
  updated_at: number;
}

export interface PlaylistEntryRow {
  id: string;
  playlist_id: string;
  item_id: string;
  position: number;
}

export interface TotpRow {
  user_id: string;
  secret: string;
  /** null: noch nicht bestätigt. */
  enabled_at: number | null;
  last_step: number;
}

export interface InviteRow {
  id: string;
  token_hash: string;
  created_by: string;
  rights: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  used_by: string | null;
}
