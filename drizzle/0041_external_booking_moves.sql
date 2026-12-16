CREATE TABLE IF NOT EXISTS external_booking_moves (
  id TEXT PRIMARY KEY NOT NULL,
  from_room TEXT NOT NULL,
  guest_key TEXT NOT NULL,
  arrival TEXT NOT NULL,
  departure TEXT NOT NULL,
  moved_by TEXT NOT NULL REFERENCES accounts(id),
  UNIQUE (from_room, guest_key, arrival, departure)
);
