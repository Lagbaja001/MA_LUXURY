CREATE TABLE IF NOT EXISTS booking_sheet_sync (
  id INTEGER PRIMARY KEY CHECK (id=1),
  file_id TEXT,
  sheet_year TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  revision TEXT NOT NULL,
  last_attempt TEXT,
  last_success TEXT,
  status TEXT,
  message TEXT
);
INSERT OR IGNORE INTO booking_sheet_sync (id,revision) VALUES (1,'initial');
