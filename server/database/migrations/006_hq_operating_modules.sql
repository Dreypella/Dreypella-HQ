-- Group-wide operating modules: durable records, approvals, notifications and AI governance.
CREATE TABLE hq_work_items (
  id TEXT PRIMARY KEY,
  module_key TEXT NOT NULL CHECK(module_key IN ('executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 180),
  summary TEXT NOT NULL DEFAULT '' CHECK(length(summary) <= 5000),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','blocked','awaiting_approval','completed','archived')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_hq_work_items_module_status ON hq_work_items(module_key,status,updated_at);
CREATE INDEX idx_hq_work_items_owner ON hq_work_items(owner_id,updated_at);

CREATE TABLE hq_work_item_events (
  id TEXT PRIMARY KEY,
  work_item_id TEXT NOT NULL REFERENCES hq_work_items(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  previous_state_json TEXT CHECK(previous_state_json IS NULL OR json_valid(previous_state_json)),
  new_state_json TEXT NOT NULL CHECK(json_valid(new_state_json)),
  reason TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_hq_work_item_events_item ON hq_work_item_events(work_item_id,occurred_at);
CREATE TRIGGER prevent_hq_work_item_event_update BEFORE UPDATE ON hq_work_item_events
BEGIN SELECT RAISE(ABORT,'HQ work item events are immutable.'); END;
CREATE TRIGGER prevent_hq_work_item_event_delete BEFORE DELETE ON hq_work_item_events
BEGIN SELECT RAISE(ABORT,'HQ work item events are immutable.'); END;

CREATE TABLE hq_approval_requests (
  id TEXT PRIMARY KEY,
  module_key TEXT NOT NULL CHECK(module_key IN ('executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations')),
  work_item_id TEXT REFERENCES hq_work_items(id) ON DELETE RESTRICT,
  action_description TEXT NOT NULL CHECK(length(trim(action_description)) BETWEEN 1 AND 2000),
  risk_level TEXT NOT NULL CHECK(risk_level IN ('low','medium','high','critical')),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  decision_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX idx_hq_approval_status ON hq_approval_requests(status,created_at);
CREATE INDEX idx_hq_approval_module ON hq_approval_requests(module_key,status);

CREATE TABLE hq_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 180),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 2000),
  target_type TEXT,
  target_id TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_hq_notifications_user ON hq_notifications(user_id,read_at,created_at);

CREATE TABLE ai_agent_policies (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES ai_employees(id) ON DELETE RESTRICT,
  autonomy_level TEXT NOT NULL DEFAULT 'supervised' CHECK(autonomy_level IN ('supervised','assisted','bounded')),
  allowed_modules_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allowed_modules_json)),
  allowed_tools_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allowed_tools_json)),
  approval_boundaries_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(approval_boundaries_json)),
  provider_key_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','suspended')),
  updated_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO permissions(id,description) VALUES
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
('ai.policies.manage','Create and manage AI employee autonomy policies.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions
WHERE id LIKE 'workspace.%' OR id LIKE 'hq.%' OR id LIKE 'ai.policies.%';
