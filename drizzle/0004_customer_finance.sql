CREATE TABLE stay_transactions (
  id TEXT PRIMARY KEY,
  booking TEXT NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('payment','refund')),
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  paid_on TEXT NOT NULL,
  reference TEXT NOT NULL COLLATE NOCASE,
  recorded_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  UNIQUE(kind,reference)
);
CREATE INDEX stay_transactions_booking ON stay_transactions(booking);
CREATE INDEX stay_transactions_paid_on ON stay_transactions(paid_on);
CREATE INDEX bookings_account_status ON bookings(account,status);
CREATE TABLE loyalty_rules (
  id INTEGER PRIMARY KEY CHECK (id=1),
  silver_stays INTEGER NOT NULL CHECK (silver_stays > 0),
  silver_kobo INTEGER NOT NULL CHECK (silver_kobo > 0),
  gold_stays INTEGER NOT NULL CHECK (gold_stays > silver_stays),
  gold_kobo INTEGER NOT NULL CHECK (gold_kobo > silver_kobo)
);
