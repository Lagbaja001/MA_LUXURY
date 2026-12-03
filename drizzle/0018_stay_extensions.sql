-- A stay extension the guest still has to pay for online. The extra nights are held until hold_until;
-- if they are still unpaid then, the checkout goes back to previous_departure and the price drops by extra_kobo.
CREATE TABLE stay_extensions (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  previous_departure TEXT NOT NULL,
  previous_priced_through TEXT NOT NULL,
  extra_kobo INTEGER NOT NULL CHECK (extra_kobo > 0),
  hold_until TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE INDEX stay_extensions_hold ON stay_extensions(hold_until);
