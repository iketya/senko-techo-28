CREATE TABLE es_files (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  create_key TEXT NOT NULL,
  digest TEXT,
  company_id TEXT,
  filename TEXT,
  media_type TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK(state IN ('pending','ready','removing','removed')),
  created_at TEXT NOT NULL,
  touched_at TEXT NOT NULL,
  UNIQUE(owner_id,create_key)
);
--> statement-breakpoint
CREATE INDEX es_files_owner_state ON es_files(owner_id,state,created_at DESC);
--> statement-breakpoint
CREATE INDEX es_files_recovery ON es_files(state,touched_at);
