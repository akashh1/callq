CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS calls (
  id                UUID      DEFAULT gen_random_uuid() PRIMARY KEY,
  file_name         VARCHAR(255) NOT NULL,
  file_path         VARCHAR(500) NOT NULL,
  duration_seconds  INTEGER,
  status            VARCHAR(50) DEFAULT 'pending',
  failure_reason    TEXT,
  reviewer_notes    TEXT,
  reviewed_at       TIMESTAMPTZ,
  created_at        TIMESTAMP DEFAULT NOW(),
  updated_at        TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS call_analysis (
  id                       UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  call_id                  UUID REFERENCES calls(id) ON DELETE CASCADE,
  transcript               TEXT,
  summary                  TEXT,
  sentiment                VARCHAR(20),
  overall_score            DECIMAL(3,1),
  agent_talk_percentage    INTEGER,
  customer_talk_percentage  INTEGER,
  keywords                 JSONB,
  action_items             JSONB,
  positive_observations    JSONB,
  negative_observations    JSONB,
  agent_scores             JSONB,
  questionnaire_coverage   JSONB,
  customer_qa_pairs        JSONB,
  transcript_segments      JSONB,
  created_at               TIMESTAMP DEFAULT NOW(),
  updated_at               TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calls_status ON calls(status);
CREATE INDEX IF NOT EXISTS idx_calls_created_at ON calls(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_analysis_call_id ON call_analysis(call_id);
