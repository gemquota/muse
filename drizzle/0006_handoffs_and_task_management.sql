ALTER TABLE work_items ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN due_at TEXT;
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN parent_key TEXT;
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN tags TEXT NOT NULL DEFAULT '{"items":[]}';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN evidence TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN started_at TEXT;
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN completed_at TEXT;
--> statement-breakpoint
CREATE INDEX work_items_parent_idx ON work_items (parent_key);
