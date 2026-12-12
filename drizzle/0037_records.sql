-- Money received, as written in the owner's records workbook. Re-uploading the workbook replaces these rows.
CREATE TABLE IF NOT EXISTS income_records (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  received_on TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0)
);
CREATE INDEX IF NOT EXISTS income_records_day ON income_records(received_on);
-- Spending: from the workbook (source 'sheet') or typed in on the Spending page (source 'manual').
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  spent_on TEXT NOT NULL,
  details TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('sheet','manual')),
  created_by TEXT REFERENCES accounts(id),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS expenses_day ON expenses(spent_on);
-- Caution deposits written down before the website took them.
CREATE TABLE IF NOT EXISTS caution_records (
  id TEXT PRIMARY KEY,
  paid_on TEXT NOT NULL,
  payer TEXT NOT NULL,
  occupant TEXT,
  space TEXT,
  amount_kobo INTEGER,
  refund_to TEXT,
  refunded_on TEXT,
  refund_kobo INTEGER
);
