-- Every change to a booking's apartment, dates or price, with what the owner still has to decide about the money.
-- price_state: an extra payment (extra_kobo, method) or a new price (total_kobo) entered by a manager.
-- money_state: whether money already paid counts under the old apartment or the new one.
CREATE TABLE IF NOT EXISTS booking_moves (
  id TEXT PRIMARY KEY,
  booking TEXT NOT NULL REFERENCES bookings(id),
  from_room TEXT NOT NULL,
  to_room TEXT NOT NULL,
  moved_by TEXT NOT NULL REFERENCES accounts(id),
  created TEXT NOT NULL,
  extra_kobo INTEGER CHECK (extra_kobo > 0),
  method TEXT NOT NULL DEFAULT '',
  total_kobo INTEGER CHECK (total_kobo > 0),
  price_state TEXT NOT NULL DEFAULT 'none' CHECK (price_state IN ('none','open','approved','declined','replaced')),
  money_state TEXT NOT NULL DEFAULT 'none' CHECK (money_state IN ('none','open','old','new','replaced')),
  answered_at TEXT
);
CREATE INDEX IF NOT EXISTS booking_moves_booking ON booking_moves(booking);
-- The apartment a payment counts under when that is not the booking's apartment. Empty = follows the booking.
ALTER TABLE stay_transactions ADD COLUMN counted_room TEXT;
