-- Set when a closed day is reopened because its evidence changed; cleared when it is closed again.
ALTER TABLE day ADD COLUMN reopened_note TEXT;
