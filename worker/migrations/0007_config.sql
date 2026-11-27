-- Versioned settings. The row with the latest effective_from on or before a date applies to
-- that date, so a rule change can be scheduled for a future Monday without rewriting history.
CREATE TABLE config (
  key TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (key, effective_from)
);
