CREATE TABLE IF NOT EXISTS marketplace_calendar (
  id TEXT PRIMARY KEY NOT NULL,
  room TEXT NOT NULL,
  arrival TEXT NOT NULL,
  departure TEXT NOT NULL CHECK (departure > arrival),
  expires_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('held', 'confirmed', 'released'))
);
CREATE INDEX IF NOT EXISTS marketplace_calendar_dates ON marketplace_calendar(room,arrival,departure);

DROP VIEW IF EXISTS calendar_reservations;
CREATE VIEW calendar_reservations AS
  SELECT id,room,arrival,departure,status FROM bookings
  UNION ALL
  SELECT id,room,arrival,departure,'blocked' FROM imported_booking_holds
  UNION ALL
  SELECT 'marketplace-' || id,room,arrival,departure,
    CASE state WHEN 'confirmed' THEN 'confirmed' ELSE 'pending' END
  FROM marketplace_calendar
  WHERE state='confirmed' OR (state='held' AND julianday(expires_at)>julianday('now'));
