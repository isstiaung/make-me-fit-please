-- Wrong PINs entered on the partner page, so guessing can be limited. Not part of backups.
CREATE TABLE pin_attempt (
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
