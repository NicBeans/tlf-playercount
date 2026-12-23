-- All times are unix seconds, UTC. Raw samples are kept for every region.
CREATE TABLE checks (
  ts INTEGER PRIMARY KEY,
  ok INTEGER NOT NULL,
  error TEXT
);

CREATE TABLE region_samples (
  ts INTEGER NOT NULL,
  region TEXT NOT NULL,
  players INTEGER NOT NULL,
  servers INTEGER NOT NULL,
  PRIMARY KEY (ts, region)
) WITHOUT ROWID;

CREATE TABLE server_samples (
  ts INTEGER NOT NULL,
  region TEXT NOT NULL,
  map_id TEXT NOT NULL,
  instance_type TEXT NOT NULL,
  players INTEGER NOT NULL,
  max_players INTEGER NOT NULL,
  servers INTEGER NOT NULL,
  PRIMARY KEY (ts, region, map_id, instance_type)
) WITHOUT ROWID;

-- EU rollups, recomputed from the raw samples on every check. They keep the
-- dashboard cheap however much history builds up.
CREATE TABLE eu_hourly (
  ts INTEGER PRIMARY KEY,
  total INTEGER NOT NULL,
  peak INTEGER NOT NULL,
  checks INTEGER NOT NULL
);

CREATE TABLE eu_daily (
  ts INTEGER PRIMARY KEY,
  total INTEGER NOT NULL,
  peak INTEGER NOT NULL,
  checks INTEGER NOT NULL
);

CREATE TABLE eu_map_daily (
  ts INTEGER NOT NULL,
  map_id TEXT NOT NULL,
  instance_type TEXT NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY (ts, map_id, instance_type)
) WITHOUT ROWID;

-- The dashboard's JSON, rebuilt after each check, so a page view reads one row.
CREATE TABLE snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL
);
