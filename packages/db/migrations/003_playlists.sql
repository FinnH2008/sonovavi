-- Wiedergabelisten gehören je einem Konto. Derselbe Titel darf mehrfach vorkommen.
CREATE TABLE playlists (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX playlists_user ON playlists(user_id);

CREATE TABLE playlist_entries (
  id TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL
) STRICT;
CREATE INDEX playlist_entries_list ON playlist_entries(playlist_id, position);
CREATE INDEX playlist_entries_item ON playlist_entries(item_id);
