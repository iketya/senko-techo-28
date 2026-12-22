CREATE TABLE contact_requests (
  receipt TEXT PRIMARY KEY NOT NULL,
  received_at TEXT NOT NULL,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  reply_email TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX contact_requests_received_at ON contact_requests(received_at);
