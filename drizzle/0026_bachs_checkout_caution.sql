ALTER TABLE bachs_checkouts ADD COLUMN caution_kobo INTEGER NOT NULL DEFAULT 0 CHECK (caution_kobo >= 0);
