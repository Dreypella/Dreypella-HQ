-- PostgreSQL migration 0005: HQ operating modules, AI governance, assistant history and AI task runs.
-- Mirrors SQLite migrations 006 and 014-017 plus 031.

CREATE TABLE IF NOT EXISTS hq_work_items (
  id TEXT PRIMARY KEY,
  module_key TEXT NOT NULL CHECK(module_key IN ('executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations')),
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  summary TEXT NOT NULL DEFAULT '' CHECK(char_length(summary)<=5000),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','blocked','awaiting_approval','completed','archived')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_work_items_module_status ON hq_work_items(module_key,status,updated_at);
CREATE INDEX IF NOT EXISTS idx_hq_work_items_owner ON hq_work_items(owner_id,updated_at);

CREATE TABLE IF NOT EXISTS hq_work_item_events (
  id TEXT PRIMARY KEY,
  work_item_id TEXT NOT NULL REFERENCES hq_work_items(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  previous_state_json JSONB,
  new_state_json JSONB NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_work_item_events_item ON hq_work_item_events(work_item_id,occurred_at);

CREATE TABLE IF NOT EXISTS hq_approval_requests (
  id TEXT PRIMARY KEY,
  module_key TEXT NOT NULL CHECK(module_key IN ('executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations')),
  work_item_id TEXT REFERENCES hq_work_items(id) ON DELETE RESTRICT,
  action_description TEXT NOT NULL CHECK(char_length(btrim(action_description)) BETWEEN 1 AND 2000),
  risk_level TEXT NOT NULL CHECK(risk_level IN ('low','medium','high','critical')),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  decision_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_hq_approval_status ON hq_approval_requests(status,created_at);
CREATE INDEX IF NOT EXISTS idx_hq_approval_module ON hq_approval_requests(module_key,status);

CREATE TABLE IF NOT EXISTS hq_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 1 AND 180),
  message TEXT NOT NULL CHECK(char_length(message) BETWEEN 1 AND 2000),
  target_type TEXT,
  target_id TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_notifications_user ON hq_notifications(user_id,read_at,created_at);

CREATE TABLE IF NOT EXISTS ai_agent_policies (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES ai_employees(id) ON DELETE RESTRICT,
  autonomy_level TEXT NOT NULL DEFAULT 'supervised' CHECK(autonomy_level IN ('supervised','assisted','bounded')),
  allowed_modules_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_modules_json)='array'),
  allowed_tools_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_tools_json)='array'),
  approval_boundaries_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(approval_boundaries_json)='array'),
  provider_key_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','suspended')),
  updated_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_policy_reviews (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES ai_agent_policies(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK(decision IN ('active','suspended')),
  reviewed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 1000),
  decided_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_policy_reviews_policy ON ai_policy_reviews(policy_id,decided_at);

CREATE TABLE IF NOT EXISTS hq_assistant_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL DEFAULT 'Executive coordination',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS hq_assistant_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES hq_assistant_conversations(id) ON DELETE RESTRICT,
  sender_type TEXT NOT NULL CHECK(sender_type IN ('human','assistant')),
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 10000),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_assistant_messages_conversation ON hq_assistant_messages(conversation_id,created_at);
CREATE TABLE IF NOT EXISTS hq_assistant_events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES hq_assistant_conversations(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_assistant_events_time ON hq_assistant_events(occurred_at);

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
  granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(user_id,permission_id)
);
CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions(user_id,permission_id);
CREATE TABLE IF NOT EXISTS user_permission_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('permission_granted','permission_revoked')),
  reason TEXT NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 1000),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_permission_events_user ON user_permission_events(user_id,occurred_at);

CREATE TABLE IF NOT EXISTS ai_task_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  ai_employee_id TEXT NOT NULL REFERENCES ai_employees(id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL REFERENCES ai_agent_policies(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK(provider='openai'),
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','awaiting_human_review','failed')),
  request_json JSONB NOT NULL,
  output_text TEXT NOT NULL DEFAULT '',
  error_text TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_task ON ai_task_runs(task_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_employee ON ai_task_runs(ai_employee_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_status ON ai_task_runs(status,started_at);

INSERT INTO roles(id,name,description,is_system_role,created_at)
VALUES('founder_authority','Founder Authority','Protected read-only oversight identity.',TRUE,now())
ON CONFLICT(id) DO NOTHING;

INSERT INTO permissions(id,description) VALUES
('workspace.read','Read authorised HQ operating module records.'),
('workspace.create','Create HQ operating module records.'),
('workspace.manage','Manage HQ operating module records.'),
('hq.approvals.read','Read group-wide high-impact approval requests.'),
('hq.approvals.request','Request approval for a high-impact action.'),
('hq.approvals.decide','Approve or reject high-impact actions as an authorised human.'),
('hq.notifications.read','Read personal HQ notifications.'),
('hq.notifications.manage','Mark personal HQ notifications as read.'),
('hq.audit.read','Read immutable HQ operating and security audit history.'),
('ai.policies.read','Read AI employee autonomy policies.'),
('ai.policies.manage','Create and manage AI employee autonomy policies.'),
('ai.policies.approve','Review and approve or suspend AI employee operating policies.'),
('assistant.use','Use the persistent CEO executive coordination assistant.'),
('founder.authority.read','Read protected Founder Authority oversight information.'),
('departments.read','Read the company department registry.'),
('security.audit.read','Read security audit history.'),
('tasks.scope_all','Read tasks across all departments.'),
('tasks.create_all','Create tasks across all departments.'),
('tasks.update_all','Update tasks across all departments.'),
('tasks.update_department','Update tasks within authorised departments.'),
('tasks.assign','Assign and reassign tasks within authorised scope.'),
('departments.manage','Create and manage company departments.'),
('departments.manage_members','Manage department memberships and leadership.'),
('workforce.read','Read proposed positions and AI workforce records.'),
('workforce.manage','Manage workforce positions and organisational assignments.'),
('workforce.structure.manage','Manage organisational units, authorised posts and reporting structure.'),
('workforce.appointments.manage','Appoint, transfer, promote, suspend and end workforce appointments.'),
('workforce.positions.approve','Approve or reject proposed workforce positions with a recorded reason.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO permissions(id,description)
SELECT 'workspace.'||module||'.'||permission,upper(permission)||' access for the '||module||' workspace.'
FROM unnest(ARRAY['executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations']) AS m(module)
CROSS JOIN unnest(ARRAY['read','create','manage']) AS p(permission)
ON CONFLICT(id) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,now() FROM permissions
WHERE id IN (
 'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
 'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
 'security.audit.read',
 'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
 'workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read',
 'workspace.reports.read','workspace.company-memory.read','workspace.investment.read',
 'workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read',
 'workspace.customer-relations.read'
)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_reject_immutable_hq_record()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'HQ audit and review records are immutable.' USING ERRCODE='55000'; END;
$$;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['hq_work_item_events','ai_policy_reviews','hq_assistant_messages','hq_assistant_events','user_permission_events']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I','prevent_'||t||'_update',t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION dreypella_reject_immutable_hq_record()','prevent_'||t||'_update',t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I','prevent_'||t||'_delete',t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION dreypella_reject_immutable_hq_record()','prevent_'||t||'_delete',t);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage',
    'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
    'workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read',
    'workspace.reports.read','workspace.company-memory.read','workspace.investment.read',
    'workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read',
    'workspace.customer-relations.read'
  ) THEN RAISE EXCEPTION 'Founder Authority permissions are restricted to read-only oversight.' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation ON role_permissions;
CREATE TRIGGER prevent_founder_permission_escalation BEFORE INSERT OR UPDATE ON role_permissions
FOR EACH ROW EXECUTE FUNCTION dreypella_guard_founder_role_permissions();

CREATE OR REPLACE FUNCTION dreypella_guard_protected_user_permissions()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_user TEXT;
BEGIN
  target_user=CASE WHEN TG_OP='DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  IF EXISTS(SELECT 1 FROM user_roles WHERE user_id=target_user AND role_id IN ('ceo','founder_authority')) THEN
    RAISE EXCEPTION 'Protected CEO and Founder Authority accounts cannot receive or lose direct permission grants.' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_protected_user_permission_grant ON user_permissions;
CREATE TRIGGER prevent_protected_user_permission_grant BEFORE INSERT OR UPDATE ON user_permissions
FOR EACH ROW EXECUTE FUNCTION dreypella_guard_protected_user_permissions();
DROP TRIGGER IF EXISTS prevent_protected_user_permission_delete ON user_permissions;
CREATE TRIGGER prevent_protected_user_permission_delete BEFORE DELETE ON user_permissions
FOR EACH ROW EXECUTE FUNCTION dreypella_guard_protected_user_permissions();

CREATE OR REPLACE FUNCTION dreypella_guard_terminal_ai_task_run()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('awaiting_human_review','failed') THEN
    RAISE EXCEPTION 'Completed AI task run records are immutable.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_terminal_ai_task_run_update ON ai_task_runs;
CREATE TRIGGER prevent_terminal_ai_task_run_update BEFORE UPDATE ON ai_task_runs
FOR EACH ROW EXECUTE FUNCTION dreypella_guard_terminal_ai_task_run();
DROP TRIGGER IF EXISTS prevent_ai_task_run_delete ON ai_task_runs;
CREATE TRIGGER prevent_ai_task_run_delete BEFORE DELETE ON ai_task_runs
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_immutable_hq_record();
