-- Reihen der Startseite: Reihenfolge und Sichtbarkeit je Konto.
CREATE TABLE home_rows (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, row_id)
) STRICT, WITHOUT ROWID;

-- Aus „Weiterschauen“ genommen, ohne Stelle oder Gesehen zu ändern.
-- Bei Serien betrifft es den Vorschlag der nächsten Folge.
ALTER TABLE user_data ADD COLUMN continue_hidden INTEGER NOT NULL DEFAULT 0;
