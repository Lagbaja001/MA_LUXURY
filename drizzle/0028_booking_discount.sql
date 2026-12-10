ALTER TABLE booking_prices ADD COLUMN discount_kobo INTEGER NOT NULL DEFAULT 0 CHECK (discount_kobo >= 0);
