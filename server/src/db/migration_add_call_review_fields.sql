-- Reviewer workflow (optional notes + mark reviewed)
ALTER TABLE calls ADD COLUMN IF NOT EXISTS reviewer_notes TEXT;
ALTER TABLE calls ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
