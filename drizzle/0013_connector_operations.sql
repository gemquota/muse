CREATE TABLE connector_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  operation_key TEXT NOT NULL,
  connector_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  account_ref TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  permission_scope TEXT NOT NULL,
  risk TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  approval_digest TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'prepared',
  approved_digest TEXT,
  approved_at INTEGER,
  approved_by TEXT NOT NULL DEFAULT '',
  next_attempt_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  lease_token TEXT,
  lease_expires_at INTEGER,
  executor_identity TEXT NOT NULL DEFAULT '',
  dispatched_at INTEGER,
  receipt_json TEXT NOT NULL DEFAULT '{}',
  outcome_evidence TEXT NOT NULL DEFAULT '',
  verifier_identity TEXT NOT NULL DEFAULT '',
  verified_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX connector_operations_key_idx ON connector_operations (operation_key);
--> statement-breakpoint
CREATE INDEX connector_operations_status_expiry_idx ON connector_operations (status, expires_at, id);
