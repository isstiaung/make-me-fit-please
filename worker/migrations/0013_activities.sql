-- Runs, walks and other sessions recorded by the watch and read through Health Connect.
CREATE TABLE activity (
  id TEXT PRIMARY KEY,           -- Health Connect's own id for the session
  date TEXT NOT NULL,            -- the day it started on, in their timezone
  type TEXT NOT NULL,            -- e.g. running, walking, badminton
  title TEXT NOT NULL,
  started_at TEXT NOT NULL,
  minutes REAL NOT NULL,
  distance_m REAL,
  source TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX activity_date ON activity (date);
