-- Zugriff von unterwegs je Konto; standardmäßig erlaubt, damit niemand ausgesperrt wird.
ALTER TABLE users ADD COLUMN remote_allowed INTEGER NOT NULL DEFAULT 1;
-- Zusätzliche Grenze in Bit je Sekunde für unterwegs; NULL heißt ohne eigene Grenze.
ALTER TABLE users ADD COLUMN remote_bitrate INTEGER;
