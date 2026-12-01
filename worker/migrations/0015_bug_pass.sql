-- Who wrote a row of targets: 'review', 'hand' or 'maintenance'. Null on rows from before this.
-- The Sunday review must tell its own earlier row for next Monday from one set by hand that day.
ALTER TABLE target_set ADD COLUMN source TEXT;
-- Whether a watch session has already ticked an item in a plan, so it is applied once however
-- many times it is sent, and can be applied later if the plan did not exist yet.
ALTER TABLE activity ADD COLUMN applied INTEGER NOT NULL DEFAULT 0;
-- Which page a wrong PIN was entered on, so the partner page and the checklist lock separately.
ALTER TABLE pin_attempt ADD COLUMN door TEXT;
