ALTER TABLE work_items ADD COLUMN task_id TEXT;
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN context_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN constraints_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN reporting_identity TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'not_required';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN dispatch_payload_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN executor_status TEXT NOT NULL DEFAULT 'not_started';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified';
--> statement-breakpoint
ALTER TABLE work_items ADD COLUMN verification_evidence TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX work_items_task_id_idx ON work_items (task_id);
--> statement-breakpoint
CREATE INDEX work_items_external_key_idx ON work_items (external_key);
