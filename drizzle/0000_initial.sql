CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('guest','staff','owner')));
CREATE TABLE sessions (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
CREATE TABLE bookings (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), room TEXT NOT NULL, arrival TEXT NOT NULL, departure TEXT NOT NULL);
CREATE INDEX room_dates ON bookings(room, arrival, departure);
CREATE TABLE reports (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), room TEXT NOT NULL, category TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open', created TEXT NOT NULL);
