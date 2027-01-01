-- Quellen für Live-TV: eine M3U-Liste oder ein HDHomeRun-Tuner.
CREATE TABLE livetv_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('m3u', 'hdhomerun')),
  url TEXT NOT NULL,
  guide_url TEXT,
  tuners INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  refreshed_at INTEGER,
  error TEXT
) STRICT;

CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES livetv_sources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  number TEXT,
  logo TEXT,
  group_name TEXT,
  url TEXT NOT NULL
) STRICT;
CREATE INDEX channels_source ON channels(source_id);

CREATE TABLE programs (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  description TEXT,
  PRIMARY KEY (channel_id, start_ms)
) STRICT, WITHOUT ROWID;
CREATE INDEX programs_title ON programs(title COLLATE NOCASE);

-- Serienaufnahme: alles mit diesem Titel, auf einem oder jedem Sender.
CREATE TABLE recording_rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  channel_id TEXT REFERENCES channels(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE recordings (
  id TEXT PRIMARY KEY,
  channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
  channel_name TEXT NOT NULL,
  rule_id TEXT REFERENCES recording_rules(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'recording', 'done', 'failed', 'cancelled')),
  file TEXT,
  error TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX recordings_status ON recordings(status, start_ms);

-- Recht je Konto; NULL heißt: folgt dem Kinderschutz.
ALTER TABLE users ADD COLUMN can_livetv INTEGER;
