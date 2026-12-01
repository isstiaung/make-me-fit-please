-- A dose can be recorded as skipped: a choice, not a blank. Rows from before this are doses taken.
ALTER TABLE supplement_dose ADD COLUMN status TEXT NOT NULL DEFAULT 'taken';
-- Something the person chose not to do on a day: a reminder's job ('whey', 'meal', 'check', 'sunday')
-- or a daily habit ('habit:<key>'). It answers that thing's reminders and is shown as skipped.
CREATE TABLE skip (
  date TEXT NOT NULL,
  thing TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, thing)
);
