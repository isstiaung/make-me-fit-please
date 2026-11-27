-- Read from the watch through Android Health Connect.
ALTER TABLE day ADD COLUMN steps INTEGER;
-- Sleep that ended on this date (the night before), in hours, and the local time it began.
ALTER TABLE day ADD COLUMN sleep_hours REAL;
ALTER TABLE day ADD COLUMN lights_out TEXT;
