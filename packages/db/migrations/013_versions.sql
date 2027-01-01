-- Vorab umgewandelte Fassungen; die Dateien liegen im Datenordner.
CREATE TABLE versions (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  profile TEXT NOT NULL,
  status TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,
  estimate INTEGER NOT NULL DEFAULT 0,
  source_size INTEGER NOT NULL,
  source_mtime_ms INTEGER NOT NULL,
  -- JSON über die fertige Datei: Maße, Bitrate, Spuren
  meta TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (file_id, profile)
) STRICT;
