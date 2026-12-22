CREATE TABLE calendar_bookings (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL,
  create_digest TEXT,
  event_date TEXT,
  event_time TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  company_id TEXT,
  job_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  es_ids TEXT NOT NULL DEFAULT '[]',
  file_ids TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_id, id)
);
--> statement-breakpoint
CREATE INDEX calendar_bookings_owner_date
  ON calendar_bookings (owner_id, event_date, event_time, id)
  WHERE event_date IS NOT NULL;
