-- A second timeline for viewers outside Slovakia, without the items STVR geo-locks to SK.
ALTER TABLE channels ADD COLUMN world_start_s REAL NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN world_total_s INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN world_start_s INTEGER;

CREATE INDEX items_by_world_start ON items (channel_id, world_start_s);
