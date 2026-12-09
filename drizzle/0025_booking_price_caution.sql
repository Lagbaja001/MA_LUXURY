ALTER TABLE booking_prices ADD COLUMN caution_kobo INTEGER NOT NULL DEFAULT 0 CHECK (caution_kobo >= 0);
