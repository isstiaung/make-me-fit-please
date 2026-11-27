CREATE TABLE measurement (
  date TEXT PRIMARY KEY,
  waist_cm REAL,
  neck_cm REAL
);

-- Strength and conditioning test, taken every 4 weeks.
CREATE TABLE benchmark (
  date TEXT PRIMARY KEY,
  pushups INTEGER,
  pullups INTEGER,
  plank_sec INTEGER,
  run_km REAL,
  run_min REAL
);

-- The coach's Sunday review for the week starting on week_start (a Monday).
CREATE TABLE review (
  week_start TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A week whose stake has been paid.
CREATE TABLE stake_settlement (
  week_start TEXT PRIMARY KEY,
  amount_inr INTEGER NOT NULL,
  settled_at TEXT NOT NULL DEFAULT (datetime('now'))
);
