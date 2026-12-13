-- CampaignIQ AI — Production PostgreSQL / Supabase Migration
-- Preserves full relational integrity across users, datasets, campaigns,
-- marketing requests, evidence, conditions, calculations, agent runs,
-- evaluations, batches, and audit logs.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'analyst', 'reviewer', 'viewer')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS source_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  sha256_hash TEXT NOT NULL,
  row_count INTEGER,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dataset_namespace, sha256_hash)
);

CREATE TABLE IF NOT EXISTS campaigns (
  campaign_id TEXT PRIMARY KEY,
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  request_count INTEGER NOT NULL DEFAULT 0,
  total_budget_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
  objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
  success_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  secondary_metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS marketing_requests (
  case_id TEXT PRIMARY KEY,
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  row_index INTEGER NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE CASCADE,
  source_file_id UUID REFERENCES source_files(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  as_of TEXT NOT NULL,
  decision_deadline TEXT NOT NULL,
  budget_usd NUMERIC(14, 2),
  budget_raw TEXT NOT NULL,
  objective TEXT NOT NULL,
  success_event TEXT NOT NULL,
  outcome_value_usd NUMERIC(14, 4),
  outcome_value_raw TEXT NOT NULL,
  incentive_cost_usd NUMERIC(14, 4),
  incentive_cost_raw TEXT NOT NULL,
  secondary_metric TEXT NOT NULL,
  secondary_operator TEXT NOT NULL,
  secondary_limit_pct NUMERIC(10, 4),
  secondary_limit_raw TEXT NOT NULL,
  parsed_structure JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_requests_namespace ON marketing_requests(dataset_namespace);
CREATE INDEX IF NOT EXISTS idx_requests_campaign ON marketing_requests(campaign_id);
CREATE INDEX IF NOT EXISTS idx_requests_objective ON marketing_requests(objective);
CREATE INDEX IF NOT EXISTS idx_requests_secondary_metric ON marketing_requests(secondary_metric);

CREATE TABLE IF NOT EXISTS evidence_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  source_file_id UUID REFERENCES source_files(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  evidence_type TEXT NOT NULL,
  related_campaign_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  related_case_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  location_ref TEXT NOT NULL,
  effective_date TEXT,
  version TEXT NOT NULL DEFAULT '1.0',
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low', 'unverified')),
  conflict_flag BOOLEAN NOT NULL DEFAULT FALSE,
  extracted_summary TEXT NOT NULL,
  structured_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS condition_registry (
  condition_id TEXT PRIMARY KEY,
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  description TEXT NOT NULL,
  source_file TEXT NOT NULL,
  source_location TEXT NOT NULL,
  related_case_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  relevant_metric TEXT NOT NULL,
  required_rule TEXT NOT NULL,
  implementation_status TEXT NOT NULL,
  test_status TEXT NOT NULL,
  evidence_status TEXT NOT NULL,
  unresolved_status TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS batch_jobs (
  job_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')),
  total_cases INTEGER NOT NULL,
  processed_cases INTEGER NOT NULL DEFAULT 0,
  succeeded_cases INTEGER NOT NULL DEFAULT 0,
  failed_cases INTEGER NOT NULL DEFAULT 0,
  checkpoint_case_id TEXT,
  concurrency INTEGER NOT NULL DEFAULT 2,
  use_gemini BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_runs (
  run_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID REFERENCES batch_jobs(job_id) ON DELETE SET NULL,
  case_id TEXT NOT NULL REFERENCES marketing_requests(case_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'needs_evidence')),
  model_used TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration_ms INTEGER,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS agent_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  step_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  tool_input JSONB NOT NULL DEFAULT '{}'::jsonb,
  tool_output JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS decisions (
  decision_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id TEXT UNIQUE NOT NULL REFERENCES marketing_requests(case_id) ON DELETE CASCADE,
  run_id UUID REFERENCES agent_runs(run_id) ON DELETE SET NULL,
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  recommendation TEXT NOT NULL,
  decision_status TEXT NOT NULL CHECK (decision_status IN ('verified', 'uncertain_missing_evidence', 'constraint_violated', 'blocked')),
  allocated_budget_usd NUMERIC(14, 2),
  expected_outcomes NUMERIC(14, 4),
  computed_cpo NUMERIC(14, 4),
  computed_net_value NUMERIC(14, 2),
  secondary_metric_value NUMERIC(10, 4),
  secondary_constraint_passed BOOLEAN,
  confidence_level TEXT NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  calculations JSONB NOT NULL DEFAULT '{}'::jsonb,
  rationale TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation_results (
  evaluation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id TEXT UNIQUE NOT NULL REFERENCES marketing_requests(case_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'partially_passed', 'unresolved', 'not_testable_missing_evidence')),
  checks JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NOT NULL,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS generated_artifacts (
  artifact_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_namespace TEXT NOT NULL CHECK (dataset_namespace IN ('official', 'dev_fixture')),
  artifact_type TEXT NOT NULL CHECK (artifact_type IN ('output_csv', 'log_txt', 'traces_zip', 'source_zip')),
  file_name TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  row_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_records (
  audit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
