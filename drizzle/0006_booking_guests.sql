ALTER TABLE booking_identity ADD COLUMN guest_count INTEGER NOT NULL DEFAULT 1
  CHECK (guest_count BETWEEN 1 AND 12);
CREATE TABLE additional_booking_guests (
  booking TEXT NOT NULL REFERENCES booking_identity(booking),
  person INTEGER NOT NULL CHECK (person BETWEEN 2 AND 12),
  guest_name TEXT NOT NULL,
  id_type TEXT NOT NULL CHECK (id_type IN ('nin','passport','drivers_license')),
  PRIMARY KEY (booking,person)
);
