-- Regeln einer schlauen Sammlung als JSON; ihr Inhalt wird je Konto berechnet.
ALTER TABLE items ADD COLUMN rules TEXT;
CREATE INDEX items_rules ON items(type) WHERE rules IS NOT NULL;

-- Sprache der Angaben je Bibliothek; leer heißt wie am Server.
ALTER TABLE libraries ADD COLUMN metadata_language TEXT;

-- Gespeicherte Filter gehören je einem Konto.
CREATE TABLE saved_filters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  rules TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, page, name)
) STRICT;

-- Tonsprachen je Datei, damit der Filter nicht jede Spurliste lesen muss.
CREATE TABLE file_audio (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  PRIMARY KEY (file_id, language)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER files_audio_insert AFTER INSERT ON files BEGIN
  INSERT INTO file_audio
  SELECT DISTINCT new.id, json_extract(s.value, '$.language')
  FROM json_each(new.streams) s
  WHERE json_extract(s.value, '$.type') = 'audio'
    AND json_extract(s.value, '$.language') IS NOT NULL;
END;
CREATE TRIGGER files_audio_update AFTER UPDATE OF streams ON files BEGIN
  DELETE FROM file_audio WHERE file_id = new.id;
  INSERT INTO file_audio
  SELECT DISTINCT new.id, json_extract(s.value, '$.language')
  FROM json_each(new.streams) s
  WHERE json_extract(s.value, '$.type') = 'audio'
    AND json_extract(s.value, '$.language') IS NOT NULL;
END;

INSERT INTO file_audio
SELECT DISTINCT f.id, json_extract(s.value, '$.language')
FROM files f, json_each(f.streams) s
WHERE json_extract(s.value, '$.type') = 'audio'
  AND json_extract(s.value, '$.language') IS NOT NULL;
