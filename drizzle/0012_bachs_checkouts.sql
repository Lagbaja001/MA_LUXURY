CREATE TABLE bachs_checkouts (
  checkout_id TEXT PRIMARY KEY,
  booking TEXT NOT NULL REFERENCES bookings(id),
  reference TEXT NOT NULL UNIQUE,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  expires_at TEXT,
  payment_id TEXT,
  created TEXT NOT NULL
);
CREATE INDEX bachs_checkouts_booking ON bachs_checkouts(booking, created);
