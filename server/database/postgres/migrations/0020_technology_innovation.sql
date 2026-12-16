-- PostgreSQL migration 0020: Technology and Innovation Department operating records.
-- Release records are governance evidence; this migration does not deploy software.

CREATE TABLE IF NOT EXISTS engineering_projects (
  id TEXT PRIMARY KEY,
  project_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 180),
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','active','paused','completed','archived')),
  repository_url TEXT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engineering_projects_status ON engineering_projects(status,updated_at DESC);

CREATE TABLE IF NOT EXISTS engineering_work_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES engineering_projects(id) ON DELETE RESTRICT,
  task_id TEXT REFERENCES tasks(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 240),
  description TEXT NOT NULL DEFAULT '',
  item_type TEXT NOT NULL CHECK(item_type IN ('feature','bug','security','maintenance','research','documentation','incident_followup')),
  status TEXT NOT NULL DEFAULT 'backlog' CHECK(status IN ('backlog','ready','in_progress','review','blocked','done','cancelled')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  assignee_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  due_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engineering_work_project_status ON engineering_work_items(project_id,status,priority);
CREATE INDEX IF NOT EXISTS idx_engineering_work_assignee ON engineering_work_items(assignee_id,status,due_at);

CREATE TABLE IF NOT EXISTS engineering_architecture_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES engineering_projects(id) ON DELETE RESTRICT,
  decision_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  context TEXT NOT NULL,
  decision TEXT NOT NULL,
  consequences TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','accepted','superseded','rejected')),
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status NOT IN ('accepted','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_engineering_decisions_project ON engineering_architecture_decisions(project_id,status);

CREATE TABLE IF NOT EXISTS engineering_change_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES engineering_projects(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  change_summary TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK(risk_level IN ('low','medium','high','critical')),
  affected_services_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(affected_services_json)='array'),
  rollback_plan TEXT NOT NULL CHECK(char_length(btrim(rollback_plan)) BETWEEN 1 AND 5000),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_approval','approved','rejected','implemented','rolled_back')),
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  approval_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status NOT IN ('approved','implemented','rolled_back') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_engineering_changes_status ON engineering_change_requests(status,created_at DESC);

CREATE TABLE IF NOT EXISTS engineering_releases (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES engineering_projects(id) ON DELETE RESTRICT,
  release_version TEXT NOT NULL,
  source_commit_sha CHAR(40) NOT NULL,
  artifact_reference TEXT,
  environment TEXT NOT NULL CHECK(environment IN ('development','staging','production')),
  status TEXT NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','pending_approval','approved','deployed','failed','rolled_back','cancelled')),
  change_request_id TEXT REFERENCES engineering_change_requests(id) ON DELETE RESTRICT,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  deployed_at TIMESTAMPTZ,
  rollback_reference TEXT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(project_id,release_version,environment),
  CHECK(status NOT IN ('approved','deployed','rolled_back') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK(status<>'deployed' OR deployed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_engineering_releases_environment_status ON engineering_releases(environment,status,created_at DESC);

CREATE TABLE IF NOT EXISTS engineering_incidents (
  id TEXT PRIMARY KEY,
  incident_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  severity TEXT NOT NULL CHECK(severity IN ('sev1','sev2','sev3','sev4')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','mitigating','monitoring','resolved','closed')),
  affected_services_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(affected_services_json)='array'),
  incident_commander_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  summary TEXT NOT NULL DEFAULT '',
  opened_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  CHECK(resolved_at IS NULL OR resolved_at>=opened_at)
);
CREATE INDEX IF NOT EXISTS idx_engineering_incidents_status ON engineering_incidents(status,severity,opened_at DESC);

CREATE TABLE IF NOT EXISTS engineering_service_inventory (
  id TEXT PRIMARY KEY,
  service_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('development','staging','production')),
  owner_department TEXT NOT NULL,
  repository_url TEXT,
  data_classification TEXT NOT NULL CHECK(data_classification IN ('public','internal','confidential','restricted')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','degraded','maintenance','retired')),
  last_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engineering_service_inventory_status ON engineering_service_inventory(environment,status);

CREATE TABLE IF NOT EXISTS engineering_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engineering_events_subject ON engineering_events(subject_type,subject_id,occurred_at DESC);

CREATE OR REPLACE FUNCTION dreypella_reject_engineering_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $engineering_event$
BEGIN
  RAISE EXCEPTION 'Technology and Innovation audit events are immutable.' USING ERRCODE='55000';
END;
$engineering_event$;
DROP TRIGGER IF EXISTS prevent_engineering_event_update ON engineering_events;
CREATE TRIGGER prevent_engineering_event_update BEFORE UPDATE ON engineering_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_engineering_event_mutation();
DROP TRIGGER IF EXISTS prevent_engineering_event_delete ON engineering_events;
CREATE TRIGGER prevent_engineering_event_delete BEFORE DELETE ON engineering_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_engineering_event_mutation();

INSERT INTO permissions(id,description) VALUES
('technology.read','Read Technology and Innovation projects, releases, incidents and service inventory.'),
('technology.manage','Manage engineering projects, work items, architecture decisions and incidents.'),
('technology.release.approve','Approve controlled software releases and production change requests.')
ON CONFLICT(id) DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
WHERE id IN ('technology.read','technology.manage','technology.release.approve')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $technology_founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read','ai.voice.read',
    'investment.intelligence.read','technology.read',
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
$technology_founder_guard$;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','technology.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='technology.read')
ON CONFLICT DO NOTHING;
