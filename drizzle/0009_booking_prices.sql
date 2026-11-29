CREATE TABLE booking_prices (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  total_kobo INTEGER NOT NULL CHECK (total_kobo > 0),
  priced_through TEXT NOT NULL
);
