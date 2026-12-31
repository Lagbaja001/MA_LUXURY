-- Owner-made documents and corrections. Each revision keeps its own validated
-- amounts and dates, independent of subsequent changes to prices or payments.
CREATE TABLE IF NOT EXISTS document_revisions (
  document_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  created TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (document_id, revision)
);
