-- Angaben zur Entstehung als JSON und die Herkunft jeder Wertung.
ALTER TABLE items ADD COLUMN facts TEXT;
ALTER TABLE ratings ADD COLUMN provider TEXT;
