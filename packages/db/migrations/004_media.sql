-- Medienverwaltung: Papierkorb und von Hand zugeordnete Fassungen.
ALTER TABLE files ADD COLUMN trashed_at INTEGER;
-- Von Hand zusammengelegt oder abgetrennt: Der Scan ordnet die Datei nicht neu zu.
ALTER TABLE files ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

-- Ohne Kaskade, damit nichts im Papierkorb unauffindbar wird.
CREATE TABLE trash (
  id TEXT PRIMARY KEY,
  file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  root TEXT NOT NULL,
  original_path TEXT NOT NULL,
  -- Alle verschobenen Dateien samt Begleitern: [{"from": …, "to": …}]
  moves TEXT NOT NULL,
  size INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL
) STRICT;
