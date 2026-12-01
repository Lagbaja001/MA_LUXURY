CREATE TABLE password_resets (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX password_resets_account ON password_resets(account, created);
