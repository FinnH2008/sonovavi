-- Zwei-Faktor-Anmeldung und Einladungen. Nur neue Tabellen: Bestehende Konten
-- bleiben, wie sie sind, bis jemand den zweiten Faktor selbst einschaltet.

CREATE TABLE user_totp (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Base32. Zum Rechnen braucht es das Geheimnis selbst, ein Hash genügt nicht.
  secret TEXT NOT NULL,
  -- NULL: begonnen, aber noch nicht mit einem Code bestätigt.
  enabled_at INTEGER,
  -- Letztes angenommenes Zeitfenster; kein Code gilt zweimal.
  last_step INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, code_hash)
) STRICT;

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Rechte des künftigen Kontos als JSON; niemals die Verwaltung.
  rights TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT REFERENCES users(id) ON DELETE SET NULL
) STRICT;
