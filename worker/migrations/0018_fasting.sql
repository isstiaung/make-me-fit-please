-- Fasts the person times themselves: started and ended by hand, each with its own goal.
-- At most one is running (ended_at NULL) at a time.
CREATE TABLE IF NOT EXISTS fast (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  goal_hours REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS fast_started ON fast (started_at);
CREATE UNIQUE INDEX IF NOT EXISTS fast_one_running ON fast ((ended_at IS NULL)) WHERE ended_at IS NULL;
