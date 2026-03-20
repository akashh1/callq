-- Stores the last pipeline error when status = failed (for support / UI).
ALTER TABLE calls ADD COLUMN IF NOT EXISTS failure_reason TEXT;
