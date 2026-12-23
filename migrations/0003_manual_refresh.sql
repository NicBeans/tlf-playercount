CREATE TABLE manual_refresh (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at INTEGER NOT NULL,
  result TEXT
);

INSERT INTO manual_refresh (id, started_at) VALUES (1, 0);
