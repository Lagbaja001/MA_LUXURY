CREATE TABLE IF NOT EXISTS bachs_split_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  mode TEXT NOT NULL CHECK (mode IN ('active','paused')),
  activated_at INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  opay_id TEXT NOT NULL,
  moniepoint_id TEXT NOT NULL,
  lease TEXT,
  lease_until INTEGER,
  last_run INTEGER,
  last_result TEXT
);

CREATE TABLE IF NOT EXISTS bachs_split_payouts (
  reference TEXT PRIMARY KEY,
  site TEXT NOT NULL CHECK (site IN ('ma-luxury','make-it-sell')),
  destination TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo>0),
  fee_kobo INTEGER NOT NULL CHECK (fee_kobo>=0),
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitting','pending','processing','completed','failed')),
  provider_id TEXT UNIQUE,
  debit_kobo INTEGER
);
