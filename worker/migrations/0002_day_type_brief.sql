-- 'full', 'light' or 'floor'. NULL on a past day means a miss.
ALTER TABLE day ADD COLUMN day_type TEXT;

-- One coach brief per day, stored as the JSON the coach returned.
CREATE TABLE brief (
  date TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
