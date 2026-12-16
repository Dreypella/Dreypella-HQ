-- PostgreSQL migration 0018: per-employee voice and visual identity foundations.
-- Provider secrets and raw audio are intentionally excluded from these records.

CREATE TABLE IF NOT EXISTS ai_employee_visual_profiles (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES ai_employees(id) ON DELETE RESTRICT,
  avatar_type TEXT NOT NULL DEFAULT 'illustrated' CHECK(avatar_type IN ('illustrated','generated','provided')),
  asset_object_key TEXT,
  display_label TEXT NOT NULL CHECK(char_length(btrim(display_label)) BETWEEN 1 AND 120),
  accessibility_description TEXT NOT NULL DEFAULT '',
  visual_state TEXT NOT NULL DEFAULT 'neutral' CHECK(visual_state IN ('neutral','listening','speaking','thinking','unavailable')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','suspended')),
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ai_visual_profiles_status ON ai_employee_visual_profiles(status);

CREATE TABLE IF NOT EXISTS ai_employee_voice_profiles (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES ai_employees(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK(provider IN ('openai','browser','local')),
  model TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  language_code TEXT NOT NULL DEFAULT 'en',
  style_description TEXT NOT NULL DEFAULT '',
  provider_key_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','suspended')),
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ai_voice_profiles_status ON ai_employee_voice_profiles(status);

CREATE TABLE IF NOT EXISTS ai_voice_sessions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES ai_employees(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  transport TEXT NOT NULL CHECK(transport IN ('webrtc','browser','native')),
  status TEXT NOT NULL CHECK(status IN ('created','active','standby','completed','failed','revoked')),
  microphone_consent_at TIMESTAMPTZ NOT NULL,
  camera_consent_at TIMESTAMPTZ,
  transcript_storage_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  audio_storage_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK(audio_storage_enabled=FALSE),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  end_reason TEXT NOT NULL DEFAULT '',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(metadata_json)='object'),
  CHECK(ended_at IS NULL OR ended_at>=started_at)
);
CREATE INDEX IF NOT EXISTS idx_ai_voice_sessions_user_time ON ai_voice_sessions(user_id,started_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_voice_sessions_employee_time ON ai_voice_sessions(employee_id,started_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_voice_sessions_status ON ai_voice_sessions(status,started_at);

CREATE TABLE IF NOT EXISTS ai_voice_session_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES ai_voice_sessions(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','ai_employee','system')),
  actor_id TEXT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_voice_session_events_session ON ai_voice_session_events(session_id,occurred_at);

CREATE TABLE IF NOT EXISTS ai_voice_tool_invocations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES ai_voice_sessions(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL REFERENCES ai_employees(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  tool_name TEXT NOT NULL,
  policy_id TEXT REFERENCES ai_agent_policies(id) ON DELETE RESTRICT,
  request_hash CHAR(64) NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('proposed','awaiting_approval','approved','rejected','running','completed','failed','blocked')),
  approval_id TEXT REFERENCES hq_approval_requests(id) ON DELETE RESTRICT,
  result_summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_voice_tool_invocations_session ON ai_voice_tool_invocations(session_id,created_at);
CREATE INDEX IF NOT EXISTS idx_ai_voice_tool_invocations_status ON ai_voice_tool_invocations(status,created_at);

CREATE OR REPLACE FUNCTION dreypella_reject_ai_voice_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $voice_event$
BEGIN
  RAISE EXCEPTION 'AI voice session audit events are immutable.' USING ERRCODE='55000';
END;
$voice_event$;
DROP TRIGGER IF EXISTS prevent_ai_voice_session_event_update ON ai_voice_session_events;
CREATE TRIGGER prevent_ai_voice_session_event_update BEFORE UPDATE ON ai_voice_session_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_ai_voice_event_mutation();
DROP TRIGGER IF EXISTS prevent_ai_voice_session_event_delete ON ai_voice_session_events;
CREATE TRIGGER prevent_ai_voice_session_event_delete BEFORE DELETE ON ai_voice_session_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_ai_voice_event_mutation();

INSERT INTO permissions(id,description) VALUES
('ai.voice.read','Read approved AI employee voice and visual profiles and session audit.'),
('ai.voice.manage','Manage AI employee voice and visual profiles and voice session policies.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions WHERE id IN ('ai.voice.read','ai.voice.manage')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $voice_founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read','ai.voice.read',
    'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
    'workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read',
    'workspace.reports.read','workspace.company-memory.read','workspace.investment.read',
    'workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read',
    'workspace.customer-relations.read'
  ) THEN
    RAISE EXCEPTION 'Founder Authority permissions are restricted to read-only oversight.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$voice_founder_guard$;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','ai.voice.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='ai.voice.read')
ON CONFLICT DO NOTHING;
