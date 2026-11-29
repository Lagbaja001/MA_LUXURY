ALTER TABLE bookings ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed'
  CHECK (status IN ('pending','confirmed','checked_in','checked_out','cancelled','blocked'));
ALTER TABLE bookings ADD COLUMN reason TEXT NOT NULL DEFAULT '';
