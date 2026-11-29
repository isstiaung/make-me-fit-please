-- One row per supplement taken at one moment of one day. No row means not taken.
CREATE TABLE supplement_dose (
  date TEXT NOT NULL,
  moment TEXT NOT NULL,
  supplement TEXT NOT NULL,
  taken_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, moment, supplement)
);
