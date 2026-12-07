CREATE TABLE IF NOT EXISTS imported_booking_holds (
  id TEXT PRIMARY KEY NOT NULL,
  room TEXT NOT NULL,
  arrival TEXT NOT NULL,
  departure TEXT NOT NULL CHECK (departure > arrival),
  guest_name TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS imported_booking_hold_dates ON imported_booking_holds(room,arrival,departure);

CREATE VIEW IF NOT EXISTS calendar_reservations AS
  SELECT id,room,arrival,departure,status FROM bookings
  UNION ALL
  SELECT id,room,arrival,departure,'blocked' AS status FROM imported_booking_holds;
