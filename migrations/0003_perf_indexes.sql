-- Additive performance indexes for D1 lineup queries, stats aggregation, and STVR catalog refresh.
CREATE INDEX IF NOT EXISTS items_by_world_start_active ON items (channel_id, world_start_s) WHERE world_start_s IS NOT NULL;
CREATE INDEX IF NOT EXISTS items_by_source_duration ON items (source, duration_s);
CREATE INDEX IF NOT EXISTS stvr_programmes_by_channel ON stvr_programmes (channel_id);
CREATE INDEX IF NOT EXISTS stvr_programmes_by_checked ON stvr_programmes (checked_at);
