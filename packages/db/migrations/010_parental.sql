-- Kinderschutz: Sperren, Zeitgrenzen und Rechte je Konto.
ALTER TABLE users ADD COLUMN blocked_tags TEXT;
ALTER TABLE users ADD COLUMN hide_unrated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN daily_minutes INTEGER;
-- Erlaubtes Zeitfenster in Minuten seit Mitternacht (Serverzeit).
ALTER TABLE users ADD COLUMN window_from INTEGER;
ALTER TABLE users ADD COLUMN window_to INTEGER;
ALTER TABLE users ADD COLUMN can_watch_together INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN can_playlists INTEGER NOT NULL DEFAULT 1;

-- Geschaute Zeit je Tag, nur für Konten mit Tagesgrenze.
CREATE TABLE watch_time (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
) STRICT;
