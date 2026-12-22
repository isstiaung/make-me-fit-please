-- Workout changes the phone has sent and the backend has made, by the id the phone gave them.
-- A change sent again because its answer was lost is recognised and not made twice.
-- Rows are removed after two weeks; this is not their data and is left out of backups.
CREATE TABLE applied_op (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
