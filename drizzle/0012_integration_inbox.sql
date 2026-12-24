CREATE TABLE integration_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  source TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  schema_version TEXT NOT NULL DEFAULT '1',
  payload_json TEXT NOT NULL DEFAULT '{}',
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  next_attempt_at INTEGER,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_expires_at INTEGER,
  state TEXT NOT NULL DEFAULT 'received',
  error TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE UNIQUE INDEX integration_inbox_source_event_idx
  ON integration_inbox (source, provider_event_id);
--> statement-breakpoint
CREATE INDEX integration_inbox_state_received_idx
  ON integration_inbox (state, received_at, id);
