CREATE TABLE file_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL,
  path TEXT NOT NULL,
  parent TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER,
  mtime TEXT
);
--> statement-breakpoint
CREATE INDEX file_entries_version_parent_idx ON file_entries (version, parent);
--> statement-breakpoint
CREATE INDEX file_entries_version_path_idx ON file_entries (version, path);
--> statement-breakpoint
CREATE TABLE file_previews (
  path TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'pending',
  content TEXT NOT NULL DEFAULT '',
  truncated INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  fetched_at INTEGER NOT NULL
);
