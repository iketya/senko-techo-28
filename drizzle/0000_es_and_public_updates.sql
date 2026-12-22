CREATE TABLE es_entries (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL,
  create_key TEXT NOT NULL,
  create_digest TEXT,
  company_id TEXT,
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, create_key)
);
--> statement-breakpoint
CREATE INDEX es_entries_owner_updated
  ON es_entries (owner_id, updated_at DESC, id)
  WHERE deleted = 0;
--> statement-breakpoint
CREATE TABLE refresh_runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL,
  claim TEXT NOT NULL,
  checked TEXT NOT NULL,
  received TEXT NOT NULL,
  cursor INTEGER NOT NULL,
  reviewed TEXT NOT NULL,
  unavailable TEXT NOT NULL,
  job_count INTEGER NOT NULL,
  comparison_count INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE refresh_jobs (
  job_id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  job_json TEXT,
  forced_status TEXT,
  source_url TEXT NOT NULL,
  evidence TEXT NOT NULL,
  checked TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE refresh_comparison (
  company_id TEXT NOT NULL,
  field TEXT NOT NULL,
  value_json TEXT NOT NULL,
  checked TEXT NOT NULL,
  PRIMARY KEY (company_id, field)
);
