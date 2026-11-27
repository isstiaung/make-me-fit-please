-- One row per completed set of the day's coached session.
-- exercise_idx and set_idx index into that day's brief.
CREATE TABLE session_set (
  date TEXT NOT NULL,
  exercise_idx INTEGER NOT NULL,
  set_idx INTEGER NOT NULL,
  exercise_name TEXT NOT NULL,
  reps REAL,
  weight_kg REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, exercise_idx, set_idx)
);
