-- When the day's workout was started and finished in the app (ISO timestamps, UTC).
ALTER TABLE day ADD COLUMN session_started_at TEXT;
ALTER TABLE day ADD COLUMN session_finished_at TEXT;
