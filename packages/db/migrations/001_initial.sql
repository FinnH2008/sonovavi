CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT,
  pin_hash TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#d9a566',
  max_age INTEGER,
  library_ids TEXT,
  audio_language TEXT,
  subtitle_language TEXT,
  subtitle_mode TEXT NOT NULL DEFAULT 'smart',
  jellyfin_config TEXT NOT NULL DEFAULT '{}',
  preferences TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_login_at INTEGER,
  last_seen_at INTEGER
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'web',
  client TEXT NOT NULL,
  device_name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  app_version TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  remote_ip TEXT
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_device ON sessions(device_id, user_id);

CREATE TABLE libraries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('movies', 'shows', 'videos')),
  paths TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  scanned_at INTEGER
) STRICT;

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  library_id TEXT REFERENCES libraries(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  parent_id TEXT REFERENCES items(id) ON DELETE CASCADE,
  series_id TEXT REFERENCES items(id) ON DELETE CASCADE,
  -- Ordner oder Dateistamm, an dem ein Scan den Eintrag wiedererkennt.
  scan_key TEXT,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  original_title TEXT,
  tagline TEXT,
  overview TEXT,
  year INTEGER,
  premiere_date TEXT,
  end_date TEXT,
  status TEXT,
  runtime_ms INTEGER,
  -- Folge innerhalb der Staffel, bei Staffeln deren Nummer.
  number INTEGER,
  number_end INTEGER,
  season_number INTEGER,
  rating_label TEXT,
  rating_age INTEGER,
  score REAL,
  critic_score REAL,
  language TEXT,
  country TEXT,
  awards TEXT,
  homepage TEXT,
  trailer_url TEXT,
  extra_kind TEXT,
  colors TEXT,
  match_state TEXT NOT NULL DEFAULT 'pending',
  match_score REAL,
  locked TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '{}',
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  refreshed_at INTEGER
) STRICT;
CREATE UNIQUE INDEX items_scan_key ON items(library_id, type, scan_key)
  WHERE scan_key IS NOT NULL;
CREATE INDEX items_type_sort ON items(type, sort_title);
CREATE INDEX items_type_added ON items(type, added_at DESC);
CREATE INDEX items_parent ON items(parent_id, number);
CREATE INDEX items_series ON items(series_id, type, season_number, number);
CREATE INDEX items_library ON items(library_id, type);
CREATE INDEX items_match ON items(match_state) WHERE match_state = 'pending';

CREATE VIRTUAL TABLE items_fts USING fts5(
  title, original_title, content='items', content_rowid='rowid',
  tokenize="unicode61 remove_diacritics 2", prefix='2 3 4'
);
CREATE TRIGGER items_fts_insert AFTER INSERT ON items BEGIN
  INSERT INTO items_fts(rowid, title, original_title)
  VALUES (new.rowid, new.title, new.original_title);
END;
CREATE TRIGGER items_fts_delete AFTER DELETE ON items BEGIN
  INSERT INTO items_fts(items_fts, rowid, title, original_title)
  VALUES ('delete', old.rowid, old.title, old.original_title);
END;
CREATE TRIGGER items_fts_update AFTER UPDATE OF title, original_title ON items BEGIN
  INSERT INTO items_fts(items_fts, rowid, title, original_title)
  VALUES ('delete', old.rowid, old.title, old.original_title);
  INSERT INTO items_fts(rowid, title, original_title)
  VALUES (new.rowid, new.title, new.original_title);
END;

CREATE TABLE provider_ids (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (item_id, provider)
) STRICT, WITHOUT ROWID;
CREATE INDEX provider_ids_value ON provider_ids(provider, value);

CREATE TABLE ratings (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  value REAL NOT NULL,
  max REAL NOT NULL,
  votes INTEGER,
  PRIMARY KEY (item_id, source)
) STRICT, WITHOUT ROWID;

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  part INTEGER,
  edition TEXT,
  quality TEXT,
  container TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  bitrate INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  dynamic_range TEXT,
  streams TEXT NOT NULL DEFAULT '[]',
  chapters TEXT NOT NULL DEFAULT '[]',
  probed_at INTEGER,
  analyzed_at INTEGER,
  analysis_error TEXT,
  subtitles_indexed_at INTEGER,
  fingerprint BLOB,
  missing_since INTEGER,
  added_at INTEGER NOT NULL
) STRICT;
CREATE INDEX files_item ON files(item_id, position);
CREATE INDEX files_pending ON files(added_at) WHERE analyzed_at IS NULL;

CREATE TABLE light (
  file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  colors BLOB NOT NULL,
  samples INTEGER NOT NULL,
  brightness REAL NOT NULL,
  warmth REAL NOT NULL,
  saturation REAL NOT NULL,
  tempo REAL NOT NULL,
  tempo_curve TEXT NOT NULL,
  hue REAL NOT NULL,
  vector TEXT NOT NULL,
  stinger_ms INTEGER,
  aspect REAL,
  keyframes BLOB,
  trickplay TEXT
) STRICT;

CREATE TABLE segments (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (file_id, kind)
) STRICT, WITHOUT ROWID;

CREATE VIRTUAL TABLE cues USING fts5(
  text, item_id UNINDEXED, file_id UNINDEXED, language UNINDEXED,
  start_ms UNINDEXED, end_ms UNINDEXED,
  tokenize="unicode61 remove_diacritics 2"
);

CREATE TABLE images (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  path TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  blurhash TEXT,
  tag TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX images_slot ON images(item_id, kind, position);

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  image_url TEXT,
  image_path TEXT,
  biography TEXT,
  birthday TEXT,
  deathday TEXT,
  birthplace TEXT,
  tmdb_id TEXT,
  refreshed_at INTEGER
) STRICT;
CREATE INDEX people_name ON people(name COLLATE NOCASE);

CREATE TABLE credits (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  PRIMARY KEY (item_id, person_id, kind, role)
) STRICT, WITHOUT ROWID;
CREATE INDEX credits_person ON credits(person_id, kind);

-- Genres, Studios, Sender und Schlagworte
CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (kind, name)
) STRICT;
CREATE TABLE item_tags (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, tag_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX item_tags_tag ON item_tags(tag_id);

CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX collection_items_item ON collection_items(item_id);

CREATE TABLE user_data (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position_ms INTEGER NOT NULL DEFAULT 0,
  played INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played_at INTEGER,
  favorite INTEGER NOT NULL DEFAULT 0,
  favorite_at INTEGER,
  stars REAL,
  audio_index INTEGER,
  subtitle_index INTEGER,
  PRIMARY KEY (user_id, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX user_data_recent ON user_data(user_id, last_played_at DESC);

-- Jede Vorstellung wird eine Kinokarte im Filmtagebuch.
CREATE TABLE plays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  watched_ms INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  client TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT '',
  note TEXT
) STRICT;
CREATE INDEX plays_user ON plays(user_id, ended_at DESC);
