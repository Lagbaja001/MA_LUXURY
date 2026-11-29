CREATE TABLE cleaning_assignments (
  id TEXT PRIMARY KEY,
  staff TEXT NOT NULL REFERENCES accounts(id),
  room TEXT NOT NULL,
  work_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','in_progress','completed','cancelled')),
  clock_in TEXT,
  clock_out TEXT,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  CHECK (start_time < end_time)
);
CREATE INDEX cleaning_staff_schedule ON cleaning_assignments(staff,work_date,start_time,end_time);
CREATE INDEX cleaning_day ON cleaning_assignments(work_date,start_time);
