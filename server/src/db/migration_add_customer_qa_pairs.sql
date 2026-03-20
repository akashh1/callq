-- Run once on existing databases: psql $DATABASE_URL -f server/src/db/migration_add_customer_qa_pairs.sql
ALTER TABLE call_analysis
  ADD COLUMN IF NOT EXISTS customer_qa_pairs JSONB;
