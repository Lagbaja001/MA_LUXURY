-- Walk-in stays the owner or a manager types in. The stay itself is an ordinary booking.
CREATE TABLE IF NOT EXISTS walk_in_bookings (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  guest_name TEXT NOT NULL,
  phone TEXT,
  guest_count INTEGER NOT NULL DEFAULT 1 CHECK (guest_count BETWEEN 1 AND 12),
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS walk_in_phone ON walk_in_bookings(phone);

CREATE TABLE IF NOT EXISTS staff_shifts (
  id TEXT PRIMARY KEY,
  staff TEXT NOT NULL REFERENCES accounts(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS staff_shift_start ON staff_shifts(started_at);
CREATE UNIQUE INDEX IF NOT EXISTS staff_shift_open ON staff_shifts(staff) WHERE ended_at IS NULL;

-- Notes and incidents people write, and the actions the system records. Entries are never edited.
CREATE TABLE IF NOT EXISTS log_book (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('note','incident','emergency','activity')),
  room TEXT,
  booking TEXT,
  details TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS log_book_created ON log_book(created);
