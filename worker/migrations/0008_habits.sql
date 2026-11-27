-- One row per daily habit ticked.
CREATE TABLE habit_tick (
  date TEXT NOT NULL,
  key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, key)
);
