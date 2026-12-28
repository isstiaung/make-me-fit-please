-- One row per calendar day, keyed by YYYY-MM-DD.
CREATE TABLE IF NOT EXISTS day (
  date TEXT PRIMARY KEY,
  weight_kg REAL,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS food_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity TEXT,
  kcal INTEGER NOT NULL,
  protein_g REAL NOT NULL,
  -- 'ai_text', 'ai_photo', 'checklist' or 'manual'
  source TEXT NOT NULL,
  -- set for checklist rows so a tick can be undone
  checklist_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS food_entry_date ON food_entry (date);
CREATE UNIQUE INDEX IF NOT EXISTS food_entry_checklist
  ON food_entry (date, checklist_key) WHERE checklist_key IS NOT NULL;

-- Targets are versioned by date so past days are judged against the targets of the time.
CREATE TABLE IF NOT EXISTS target_set (
  effective_from TEXT PRIMARY KEY,
  kcal INTEGER NOT NULL,
  protein_g INTEGER NOT NULL,
  steps INTEGER NOT NULL,
  reason TEXT
);
INSERT OR IGNORE INTO target_set (effective_from, kcal, protein_g, steps, reason)
VALUES ('2026-01-01', 2000, 120, 8000, 'Until setup is done');
