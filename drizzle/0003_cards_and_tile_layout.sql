ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN payload TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE feed_items ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE feed_items ADD COLUMN tile_w INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE feed_items ADD COLUMN tile_h INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN external_key TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
