ALTER TABLE bookings ADD COLUMN hold_until TEXT;
ALTER TABLE bookings ADD COLUMN expired_at TEXT;
UPDATE bookings SET hold_until=strftime('%Y-%m-%dT%H:%M:%fZ','now','+2 hours') WHERE status='pending';
CREATE INDEX bookings_pending_hold ON bookings(status, hold_until);
