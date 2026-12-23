-- Rollups now cover every area on the dashboard, not only EU. They are derived
-- data, so rebuild them from the raw samples and drop the EU-only versions.
CREATE TABLE area_hourly (
  area TEXT NOT NULL,
  ts INTEGER NOT NULL,
  total INTEGER NOT NULL,
  peak INTEGER NOT NULL,
  checks INTEGER NOT NULL,
  PRIMARY KEY (area, ts)
) WITHOUT ROWID;

CREATE TABLE area_daily (
  area TEXT NOT NULL,
  ts INTEGER NOT NULL,
  total INTEGER NOT NULL,
  peak INTEGER NOT NULL,
  checks INTEGER NOT NULL,
  PRIMARY KEY (area, ts)
) WITHOUT ROWID;

CREATE TABLE area_map_daily (
  area TEXT NOT NULL,
  ts INTEGER NOT NULL,
  map_id TEXT NOT NULL,
  instance_type TEXT NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY (area, ts, map_id, instance_type)
) WITHOUT ROWID;

INSERT INTO area_hourly
SELECT CASE region WHEN 'EastEurope' THEN 'EU' ELSE region END, ts - ts % 3600, SUM(players), MAX(players), COUNT(*)
FROM region_samples WHERE region IN ('EastEurope', 'Singapore') GROUP BY 1, 2;

INSERT INTO area_daily
SELECT CASE region WHEN 'EastEurope' THEN 'EU' ELSE region END, ts - ts % 86400, SUM(players), MAX(players), COUNT(*)
FROM region_samples WHERE region IN ('EastEurope', 'Singapore') GROUP BY 1, 2;

INSERT INTO area_map_daily
SELECT CASE region WHEN 'EastEurope' THEN 'EU' ELSE region END, ts - ts % 86400, map_id, instance_type, SUM(players)
FROM server_samples WHERE region IN ('EastEurope', 'Singapore') GROUP BY 1, 2, 3, 4;

DROP TABLE eu_hourly;
DROP TABLE eu_daily;
DROP TABLE eu_map_daily;
DELETE FROM snapshot;
