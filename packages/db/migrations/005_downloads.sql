-- Recht zum Herunterladen je Konto; Verwalter dürfen immer.
ALTER TABLE users ADD COLUMN can_download INTEGER NOT NULL DEFAULT 1;
