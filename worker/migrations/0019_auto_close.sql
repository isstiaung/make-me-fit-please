-- Who closed a day: 'hand' (the person did) or 'auto' (closed for them just after midnight, or just
-- before it locked, as the best type its data earned). NULL while open.
ALTER TABLE day ADD COLUMN closed_by TEXT;
UPDATE day SET closed_by = 'hand' WHERE day_type IS NOT NULL;
