-- Two letters and six digits, given once. Rows stay even if a test booking is deleted, so a number is never used again.
-- I and O are left out because they look like 1 and 0.
CREATE TABLE IF NOT EXISTS booking_numbers (
  number TEXT PRIMARY KEY CHECK (length(number)=8),
  booking TEXT NOT NULL UNIQUE,
  created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS guest_profiles (
  account TEXT PRIMARY KEY REFERENCES accounts(id),
  name TEXT NOT NULL,
  phone TEXT,
  created TEXT NOT NULL
);
INSERT OR IGNORE INTO booking_numbers (number,booking,created)
  SELECT substr('ABCDEFGHJKLMNPQRSTUVWXYZ',(random()&2147483647)%24+1,1)||substr('ABCDEFGHJKLMNPQRSTUVWXYZ',(random()&2147483647)%24+1,1)
    ||substr('000000'||((random()&2147483647)%1000000),-6),id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM bookings WHERE status<>'blocked';
CREATE TABLE IF NOT EXISTS membership_rules (
  id INTEGER PRIMARY KEY CHECK (id=1),
  silver_kobo INTEGER NOT NULL CHECK (silver_kobo > 0),
  gold_kobo INTEGER NOT NULL CHECK (gold_kobo > silver_kobo),
  platinum_kobo INTEGER NOT NULL CHECK (platinum_kobo > gold_kobo),
  points_per_1000 INTEGER NOT NULL CHECK (points_per_1000 > 0)
);
