CREATE TABLE booking_identity (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  guest_name TEXT NOT NULL,
  booked_for TEXT NOT NULL CHECK (booked_for IN ('self','someone_else')),
  id_type TEXT NOT NULL CHECK (id_type IN ('nin','passport','drivers_license')),
  removed_at TEXT
);
