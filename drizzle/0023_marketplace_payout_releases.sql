CREATE TABLE IF NOT EXISTS marketplace_payout_releases (
  booking_id TEXT PRIMARY KEY REFERENCES marketplace_calendar(id),
  ma_luxury_kobo INTEGER NOT NULL CHECK (ma_luxury_kobo>=0),
  released_at INTEGER NOT NULL
);
