CREATE TABLE channels (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  en TEXT NOT NULL,
  tag TEXT NOT NULL,
  source TEXT NOT NULL,
  local_clock INTEGER NOT NULL DEFAULT 0,
  epoch_ms INTEGER NOT NULL,
  start_s REAL NOT NULL,
  total_s INTEGER NOT NULL
);

CREATE TABLE items (
  channel_id INTEGER NOT NULL REFERENCES channels(id),
  pos INTEGER NOT NULL,
  start_s INTEGER NOT NULL,
  duration_s INTEGER NOT NULL,
  source TEXT NOT NULL,
  ref TEXT NOT NULL,
  file TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  year INTEGER,
  meta TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (channel_id, pos)
);

CREATE INDEX items_by_start ON items (channel_id, start_s);
CREATE INDEX items_by_ref ON items (source, ref);

CREATE TABLE stvr_programmes (
  programme_id INTEGER NOT NULL,
  channel_id INTEGER NOT NULL REFERENCES channels(id),
  checked_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (programme_id, channel_id)
);
