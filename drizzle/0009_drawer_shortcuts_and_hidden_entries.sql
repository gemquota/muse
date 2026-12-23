ALTER TABLE drawer_items ADD COLUMN target_type TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE drawer_items ADD COLUMN target_ref TEXT NOT NULL DEFAULT '';
