CREATE TABLE checkout_cleaning (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  queued_at TEXT NOT NULL
);
ALTER TABLE cleaning_assignments ADD COLUMN turnover TEXT REFERENCES checkout_cleaning(booking);
ALTER TABLE cleaning_assignments ADD COLUMN outcome TEXT CHECK (outcome IN ('ready','damage'));
ALTER TABLE cleaning_assignments ADD COLUMN damage_report TEXT REFERENCES reports(id);
CREATE UNIQUE INDEX cleaning_active_turnover ON cleaning_assignments(turnover)
  WHERE turnover IS NOT NULL AND status <> 'cancelled';
