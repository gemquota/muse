CREATE TABLE work_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id INTEGER,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  detail TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'agent',
  external_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX work_items_node_idx ON work_items (node_id, updated_at);
--> statement-breakpoint
CREATE INDEX work_items_key_idx ON work_items (external_key);
