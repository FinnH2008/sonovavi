-- Schlüssel für Werkzeuge. Gespeichert wird nur der Hash, der Schlüssel selbst
-- ist nach dem Anlegen nicht mehr zu sehen. Er handelt als das Konto, das ihn
-- angelegt hat.
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'full')),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;

-- Das Geheimnis zum Signieren muss im Klartext liegen, sonst ließe sich damit
-- nicht unterschreiben. Es verlässt den Server nie.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT,
  events TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_at INTEGER,
  last_ok INTEGER,
  last_message TEXT
) STRICT;

-- Hinweise auf neue Folgen, je Konto und Folge.
CREATE TABLE notices (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  PRIMARY KEY (user_id, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX notices_item ON notices(item_id);
