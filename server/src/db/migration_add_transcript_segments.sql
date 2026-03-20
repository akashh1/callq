-- Run once on existing databases: psql $DATABASE_URL -f server/src/db/migration_add_transcript_segments.sql
ALTER TABLE call_analysis
  ADD COLUMN IF NOT EXISTS transcript_segments JSONB;
