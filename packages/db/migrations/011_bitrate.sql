-- Höchste Übertragungsrate je Konto in Bit je Sekunde; NULL heißt ohne Grenze.
ALTER TABLE users ADD COLUMN max_bitrate INTEGER;
