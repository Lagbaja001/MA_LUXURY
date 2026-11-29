CREATE TABLE caution_fees (
  booking TEXT PRIMARY KEY REFERENCES bookings(id),
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  status TEXT NOT NULL CHECK (status IN ('held','refund_due','withheld','refunded')),
  collected_by TEXT NOT NULL REFERENCES accounts(id),
  collected_at TEXT NOT NULL,
  decided_by TEXT REFERENCES accounts(id),
  decided_at TEXT,
  reason TEXT NOT NULL DEFAULT '',
  refund_reference TEXT NOT NULL DEFAULT '',
  refunded_by TEXT REFERENCES accounts(id),
  refunded_at TEXT
);
