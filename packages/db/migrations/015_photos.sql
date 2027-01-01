-- Fotobibliotheken. SQLite kann eine CHECK-Regel nicht ändern, also wird die
-- Tabelle neu angelegt (beim Einspielen sind die Fremdschlüssel aus).
CREATE TABLE libraries_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('movies', 'shows', 'videos', 'photos')),
  paths TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  scanned_at INTEGER,
  metadata_language TEXT
) STRICT;
INSERT INTO libraries_new (id, name, kind, paths, position, created_at, scanned_at, metadata_language)
  SELECT id, name, kind, paths, position, created_at, scanned_at, metadata_language FROM libraries;
DROP TABLE libraries;
ALTER TABLE libraries_new RENAME TO libraries;

-- Fotos sind keine Titel: So tauchen sie in keiner Film- oder Serienansicht auf.
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  -- Album: Ordner unterhalb der Wurzel, mit „/“, leer für die Wurzel.
  folder TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  -- Uhrzeit der Kamera (sonst der Datei), gerechnet wie UTC.
  taken_at INTEGER NOT NULL,
  camera TEXT,
  latitude REAL,
  longitude REAL,
  added_at INTEGER NOT NULL,
  UNIQUE (library_id, path)
) STRICT;
CREATE INDEX photos_taken ON photos(library_id, taken_at DESC, id);
CREATE INDEX photos_folder ON photos(library_id, folder, taken_at);
