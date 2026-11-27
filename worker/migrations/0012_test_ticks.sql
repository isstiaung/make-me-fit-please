-- Ticks and notes on the phone test checklist page. Not part of backups: it is about the app, not about them.
CREATE TABLE test_tick (
  key TEXT PRIMARY KEY,
  done_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE test_note (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
