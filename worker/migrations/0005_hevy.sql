-- Past workouts imported once from Hevy, so the coach knows their training history.
CREATE TABLE hevy_workout (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  title TEXT,
  -- JSON: [{ name, sets: [{ weight_kg, reps, seconds, distance_m }] }]
  exercises TEXT NOT NULL
);
CREATE INDEX hevy_workout_date ON hevy_workout (date);

-- Small derived summaries, e.g. key 'lifts' holds the per-exercise history given to the coach.
CREATE TABLE summary (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
