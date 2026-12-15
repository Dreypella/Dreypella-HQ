-- Auditable CEO orchestration plans, task dependencies, specialist assignments and human reviews.
CREATE TABLE IF NOT EXISTS ai_coordination_plans (
  id TEXT PRIMARY KEY,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  instruction TEXT NOT NULL CHECK(length(trim(instruction)) BETWEEN 1 AND 10000),
  summary TEXT NOT NULL DEFAULT '',
  risk_level TEXT NOT NULL CHECK(risk_level IN ('low','medium','high','critical')),
  status TEXT NOT NULL CHECK(status IN ('awaiting_approval','approved','running','awaiting_final_review','completed','blocked','failed','rejected')),
  planner_model TEXT NOT NULL,
  plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
  merged_output TEXT NOT NULL DEFAULT '',
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TEXT,
  final_reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  final_reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_coordination_plans_status ON ai_coordination_plans(status,updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_coordination_plans_requester ON ai_coordination_plans(requested_by,created_at);

CREATE TABLE IF NOT EXISTS ai_coordination_items (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES ai_coordination_plans(id) ON DELETE RESTRICT,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE RESTRICT,
  sequence_no INTEGER NOT NULL CHECK(sequence_no BETWEEN 0 AND 11),
  specialist_module TEXT NOT NULL,
  specialist_role TEXT NOT NULL DEFAULT '',
  assigned_ai_employee_id TEXT REFERENCES ai_employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(plan_id,sequence_no)
);
CREATE INDEX IF NOT EXISTS idx_ai_coordination_items_plan ON ai_coordination_items(plan_id,sequence_no);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(task_id,depends_on_task_id),
  CHECK(task_id<>depends_on_task_id)
);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_parent ON task_dependencies(depends_on_task_id);

CREATE TABLE IF NOT EXISTS ai_coordination_events (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES ai_coordination_plans(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','ai_employee','system')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_coordination_events_plan ON ai_coordination_events(plan_id,occurred_at);
CREATE TRIGGER IF NOT EXISTS prevent_ai_coordination_event_update BEFORE UPDATE ON ai_coordination_events
BEGIN SELECT RAISE(ABORT,'AI coordination audit events are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_ai_coordination_event_delete BEFORE DELETE ON ai_coordination_events
BEGIN SELECT RAISE(ABORT,'AI coordination audit events are immutable.'); END;

CREATE TABLE IF NOT EXISTS ai_coordination_reviews (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES ai_coordination_plans(id) ON DELETE RESTRICT,
  reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stage TEXT NOT NULL CHECK(stage IN ('plan','final_output')),
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 2000),
  reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_coordination_reviews_plan ON ai_coordination_reviews(plan_id,reviewed_at);
CREATE TRIGGER IF NOT EXISTS prevent_ai_coordination_review_update BEFORE UPDATE ON ai_coordination_reviews
BEGIN SELECT RAISE(ABORT,'AI coordination reviews are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_ai_coordination_review_delete BEFORE DELETE ON ai_coordination_reviews
BEGIN SELECT RAISE(ABORT,'AI coordination reviews are immutable.'); END;

INSERT OR IGNORE INTO permissions(id,description) VALUES
('ai.coordination.read','Read AI CEO coordination plans, dependencies and audit history.'),
('ai.coordination.plan','Create AI CEO plans and delegate approved work to specialist AI employees.'),
('ai.coordination.approve','Approve or reject AI CEO plans and final consolidated outputs.'),
('ai.coordination.run','Run eligible specialist drafts and consolidate completed work.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions WHERE id IN ('ai.coordination.read','ai.coordination.plan','ai.coordination.approve','ai.coordination.run');
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation;
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority' AND NEW.permission_id NOT IN ('founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read','workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read','security.audit.read','workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read','workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read','workspace.reports.read','workspace.company-memory.read','workspace.investment.read','workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read','workspace.customer-relations.read','trading.read','trading.risk.manage','trading.live.manage','trading.reconcile','ai.coordination.read','ai.coordination.approve')
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to governance and approved trading oversight, with high-risk AI coordination approval as an additional protected permission.'); END;

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM permissions WHERE id IN ('ai.coordination.read','ai.coordination.approve')
AND EXISTS(SELECT 1 FROM roles WHERE id='founder_authority');

-- Preserve Founder Authority separation: read oversight plus approval of high-risk coordination plans only.
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation;
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority' AND NEW.permission_id NOT IN ('founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read','workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read','security.audit.read','workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read','workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read','workspace.reports.read','workspace.company-memory.read','workspace.investment.read','workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read','workspace.customer-relations.read','trading.read','trading.risk.manage','trading.live.manage','trading.reconcile','ai.coordination.read','ai.coordination.approve')
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to governance and approved trading oversight, with high-risk AI coordination approval as an additional protected permission.'); END;
