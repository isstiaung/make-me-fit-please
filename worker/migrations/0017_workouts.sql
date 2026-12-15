-- Hevy-style workouts.
-- A set now records what kind of set it was, how long it took, a hold's or a run's time and
-- distance, and which library exercise it was. Older rows leave these empty.
ALTER TABLE session_set ADD COLUMN exercise_id TEXT;
ALTER TABLE session_set ADD COLUMN set_type TEXT;
ALTER TABLE session_set ADD COLUMN seconds REAL;
ALTER TABLE session_set ADD COLUMN distance_m REAL;
ALTER TABLE session_set ADD COLUMN took_seconds REAL;

-- A workout done besides the day's plan: from a routine, or started empty. It never counts
-- toward closing the day.
CREATE TABLE extra_workout (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  routine_key TEXT,
  title TEXT NOT NULL,
  place TEXT NOT NULL,
  -- JSON: the exercises as edited during the workout, the same shape as a brief's session.
  exercises TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX extra_workout_date ON extra_workout (date);

-- The sets of an extra workout; the same columns as session_set.
CREATE TABLE extra_set (
  workout_id TEXT NOT NULL,
  exercise_idx INTEGER NOT NULL,
  set_idx INTEGER NOT NULL,
  exercise_name TEXT NOT NULL,
  exercise_id TEXT,
  set_type TEXT,
  reps REAL,
  weight_kg REAL,
  seconds REAL,
  distance_m REAL,
  took_seconds REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workout_id, exercise_idx, set_idx)
);

-- Exercises the person adds themselves, alongside the library.
CREATE TABLE custom_exercise (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  equipment TEXT NOT NULL,
  primary_muscles TEXT NOT NULL,
  secondary_muscles TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
