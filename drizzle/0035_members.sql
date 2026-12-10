-- Guests who joined with a booking number and their NIN. Points count from that booking on.
CREATE TABLE IF NOT EXISTS members (
  account TEXT PRIMARY KEY REFERENCES accounts(id),
  booking TEXT NOT NULL UNIQUE,
  counts_from TEXT NOT NULL,
  joined_at TEXT NOT NULL,
  nin_removed_at TEXT
);
