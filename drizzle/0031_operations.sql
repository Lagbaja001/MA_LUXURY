-- Prices the owner sets in the admin. They are added to the starting prices in rooms.mjs.
CREATE TABLE IF NOT EXISTS room_prices (
  room TEXT NOT NULL,
  season TEXT NOT NULL CHECK (season IN ('standard','december')),
  from_date TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate > 0),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  PRIMARY KEY (room,season,from_date)
);
CREATE TABLE IF NOT EXISTS room_offers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 90),
  room TEXT NOT NULL DEFAULT '',
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL CHECK (to_date >= from_date),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS business_settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocked_guests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  removed_at TEXT
);
CREATE TABLE IF NOT EXISTS guest_requests (
  id TEXT PRIMARY KEY,
  booking TEXT NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  needed_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  staff TEXT REFERENCES accounts(id),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  closed_by TEXT REFERENCES accounts(id),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS guest_request_status ON guest_requests(status,created);
CREATE INDEX IF NOT EXISTS guest_request_booking ON guest_requests(booking);
-- One row for each email sent about a booking, so a guest never gets the same one twice.
CREATE TABLE IF NOT EXISTS booking_messages (
  booking TEXT NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('confirmed','reminder')),
  sent_at TEXT NOT NULL,
  PRIMARY KEY (booking,kind)
);
CREATE TABLE IF NOT EXISTS email_confirmations (
  account TEXT PRIMARY KEY REFERENCES accounts(id),
  token TEXT NOT NULL,
  expires INTEGER NOT NULL,
  sent INTEGER NOT NULL DEFAULT 1,
  sent_at INTEGER NOT NULL,
  confirmed_at TEXT
);
CREATE TABLE IF NOT EXISTS sign_in_failures (
  source TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sign_in_failure_source ON sign_in_failures(source,at);
