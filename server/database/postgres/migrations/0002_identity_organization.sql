-- PostgreSQL migration 0002: identity, permissions, organization and task assignment foundations.
-- This migration follows 0001_core_tasks.sql and remains separate from SQLite migrations.

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  is_system_role BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 120),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_algorithm TEXT NOT NULL DEFAULT 'scrypt' CHECK(password_algorithm='scrypt'),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','locked')),
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  failed_login_count INTEGER NOT NULL DEFAULT 0 CHECK(failed_login_count>=0),
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_case_insensitive ON users(lower(email));
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  granted_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(user_id,role_id)
);
CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  granted_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(role_id,permission_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role_id);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission ON role_permissions(permission_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expiry ON sessions(user_id,expires_at,revoked_at);

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('anonymous','human','ai_employee','system')),
  actor_id TEXT,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failure','blocked','info')),
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_security_events_time ON security_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_security_events_actor ON security_events(actor_type,actor_id);

CREATE TABLE IF NOT EXISTS ai_employees (
  id TEXT PRIMARY KEY,
  employee_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 120),
  department TEXT NOT NULL,
  role_title TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK(status IN ('active','inactive','suspended')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  last_authenticated_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_employees_status ON ai_employees(status);
CREATE TABLE IF NOT EXISTS ai_employee_credentials (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES ai_employees(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT 'Primary credential',
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_credentials_employee ON ai_employee_credentials(employee_id,revoked_at);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  department_type TEXT NOT NULL DEFAULT 'operational' CHECK(department_type IN ('executive','operational','advisory','specialist')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','paused')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_departments_status ON departments(status);

CREATE TABLE IF NOT EXISTS workforce_positions (
  id TEXT PRIMARY KEY,
  position_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  supervisor_title TEXT NOT NULL DEFAULT 'Group CEO',
  division_scope TEXT NOT NULL DEFAULT 'Group-wide',
  authority TEXT NOT NULL DEFAULT '',
  responsibilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_boundaries_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','retired')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_positions_department ON workforce_positions(department_id,sort_order);
CREATE INDEX IF NOT EXISTS idx_positions_status ON workforce_positions(status);

CREATE TABLE IF NOT EXISTS user_department_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  membership_role TEXT NOT NULL DEFAULT 'member' CHECK(membership_role IN ('member','manager','head')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
  granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(user_id,department_id)
);
CREATE INDEX IF NOT EXISTS idx_department_memberships_user ON user_department_memberships(user_id,status);
CREATE INDEX IF NOT EXISTS idx_department_memberships_department ON user_department_memberships(department_id,status,membership_role);

CREATE TABLE IF NOT EXISTS department_membership_events (
  id TEXT PRIMARY KEY,
  membership_id TEXT NOT NULL REFERENCES user_department_memberships(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','system')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  previous_state_json JSONB,
  new_state_json JSONB NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_membership_events_membership ON department_membership_events(membership_id,occurred_at);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS department_id TEXT REFERENCES departments(id) ON DELETE RESTRICT;
UPDATE tasks t SET department_id=d.id FROM departments d
WHERE t.department_id IS NULL AND lower(trim(t.department)) IN (lower(d.id),lower(d.code),lower(d.name));
CREATE INDEX IF NOT EXISTS idx_tasks_department_id ON tasks(department_id);

CREATE TABLE IF NOT EXISTS task_assignments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  assignee_type TEXT NOT NULL CHECK(assignee_type IN ('human','ai_employee')),
  assignee_id TEXT NOT NULL,
  assigned_by_type TEXT NOT NULL CHECK(assigned_by_type IN ('human','ai_employee','system')),
  assigned_by_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  assigned_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_task_assignment ON task_assignments(task_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_task_assignments_assignee ON task_assignments(assignee_type,assignee_id,revoked_at);
CREATE INDEX IF NOT EXISTS idx_task_assignments_task ON task_assignments(task_id,assigned_at);

CREATE TABLE IF NOT EXISTS organization_units (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK(char_length(name) BETWEEN 1 AND 160),
  unit_type TEXT NOT NULL CHECK(unit_type IN ('group','subsidiary','division','business_unit')),
  parent_unit_id TEXT REFERENCES organization_units(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','retired')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(parent_unit_id IS NULL OR parent_unit_id<>id)
);
CREATE INDEX IF NOT EXISTS idx_organization_units_parent ON organization_units(parent_unit_id,status);

CREATE TABLE IF NOT EXISTS workforce_posts (
  id TEXT PRIMARY KEY,
  post_code TEXT NOT NULL UNIQUE,
  position_id TEXT NOT NULL REFERENCES workforce_positions(id) ON DELETE RESTRICT,
  organization_unit_id TEXT NOT NULL REFERENCES organization_units(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'vacant' CHECK(status IN ('vacant','occupied','frozen','retired')),
  reports_to_post_id TEXT REFERENCES workforce_posts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(reports_to_post_id IS NULL OR reports_to_post_id<>id)
);
CREATE INDEX IF NOT EXISTS idx_workforce_posts_unit ON workforce_posts(organization_unit_id,status);
CREATE INDEX IF NOT EXISTS idx_workforce_posts_position ON workforce_posts(position_id);
CREATE INDEX IF NOT EXISTS idx_workforce_posts_reporting ON workforce_posts(reports_to_post_id);

CREATE TABLE IF NOT EXISTS workforce_appointments (
  id TEXT PRIMARY KEY,
  employee_type TEXT NOT NULL CHECK(employee_type IN ('human','ai_employee')),
  employee_id TEXT NOT NULL,
  post_id TEXT NOT NULL REFERENCES workforce_posts(id) ON DELETE RESTRICT,
  appointment_type TEXT NOT NULL DEFAULT 'primary' CHECK(appointment_type IN ('primary','secondary','acting','temporary')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','ended')),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ,
  appointed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(end_at IS NULL OR end_at>=start_at),
  CHECK((status='ended' AND end_at IS NOT NULL) OR (status IN ('active','suspended') AND end_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workforce_post_current_appointment ON workforce_appointments(post_id) WHERE end_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_workforce_appointments_employee ON workforce_appointments(employee_type,employee_id,status);
CREATE INDEX IF NOT EXISTS idx_workforce_appointments_post ON workforce_appointments(post_id,start_at);

CREATE TABLE IF NOT EXISTS workforce_events (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('organization_unit','post','appointment','position')),
  subject_id TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','system')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  previous_state_json JSONB,
  new_state_json JSONB NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workforce_events_subject ON workforce_events(subject_type,subject_id,occurred_at);

CREATE TABLE IF NOT EXISTS workforce_position_reviews (
  id TEXT PRIMARY KEY,
  position_id TEXT NOT NULL UNIQUE REFERENCES workforce_positions(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
  reviewed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(char_length(trim(reason)) BETWEEN 1 AND 1000),
  decided_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workforce_position_reviews_decision ON workforce_position_reviews(decision,decided_at);

CREATE TABLE IF NOT EXISTS hq_governance_events (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('approval','ai_policy','ai_employee','finance_journal_entry','finance_account')),
  subject_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hq_governance_events_time ON hq_governance_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_hq_governance_events_subject ON hq_governance_events(subject_type,subject_id,occurred_at);

CREATE OR REPLACE FUNCTION dreypella_reject_immutable_record_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit records are immutable.' USING ERRCODE='55000'; END;
$$;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['security_events','department_membership_events','workforce_events','workforce_position_reviews','hq_governance_events']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I','prevent_'||t||'_update',t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION dreypella_reject_immutable_record_mutation()','prevent_'||t||'_update',t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I','prevent_'||t||'_delete',t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION dreypella_reject_immutable_record_mutation()','prevent_'||t||'_delete',t);
  END LOOP;
END;
$$;

INSERT INTO roles (id,name,description,is_system_role,created_at) VALUES
('ceo','Group CEO','Reserved authority assigned only through protected bootstrap.',TRUE,'2026-01-01T00:00:00.000Z'),
('staff','Staff','Human staff with explicitly granted permissions.',TRUE,'2026-01-01T00:00:00.000Z'),
('ai_employee','AI Employee','AI workforce identity with role-specific permissions.',TRUE,'2026-01-01T00:00:00.000Z') ON CONFLICT DO NOTHING;
INSERT INTO permissions (id,description) VALUES
('dashboard.read','Read permitted dashboard information.'),
('tasks.read','Read tasks within assigned scope.'),
('tasks.create','Create operational tasks.'),
('tasks.update_assigned','Update tasks within assigned scope.'),
('approvals.read','Read approval requests.'),
('approvals.request','Request approval for controlled actions.'),
('approvals.decide','Approve or reject requests when authorised.'),
('interventions.read','Read human-intervention records.'),
('interventions.create','Request human intervention.'),
('interventions.resolve','Resolve human-intervention records when authorised.'),
('users.manage','Create, disable and manage human accounts.'),
('roles.manage','Grant and revoke staff roles and permissions.'),
('ai_employees.manage','Manage AI employee identities.'),
('credentials.rotate','Issue, revoke and rotate AI employee credentials.'),
('security.audit.read','Read security and authentication audit events.'),
('settings.manage','Manage protected company settings.') ON CONFLICT DO NOTHING;
INSERT INTO departments
(id, code, name, description, department_type, created_at, updated_at)
VALUES
('executive-office','EXEC','Executive Office','CEO support, executive coordination and corporate learning.','executive','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('human-resources','HR','Human Resources','Recruitment, workforce administration and people operations.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('finance-accounting','FIN','Finance & Accounting','Financial planning, accounting, budgeting and financial controls.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('marketing','MKT','Marketing','Brand management, content, campaigns and audience development.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('sales','SALES','Sales','Sales strategy, customer acquisition and commercial opportunities.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('operations','OPS','Operations','Group-wide operating procedures and service delivery.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('technology','TECH','Technology & Digital Systems','Software, infrastructure, engineering and information systems.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('innovation','INNOV','Technological Advancement & Innovation','Research, invention, prototypes and emerging technologies.','specialist','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('business-development','BIZDEV','Business Development & Strategy','Group strategy, expansion and business opportunity research.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('customer-relations','CX','Customer Relations','Customer experience, support and service improvement.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('legal-compliance','LEGAL','Legal & Compliance','Independent legal research, compliance and risk advisory.','advisory','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('investment-intelligence','INVEST','Investment Intelligence','Investment research, opportunity discovery and risk advice.','advisory','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('financial-trading','TRADING','Financial Trading','Governed company-funded trading research, risk management and execution.','specialist','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('research-intelligence','RESEARCH','Research & Intelligence','Evidence-based research and company intelligence.','specialist','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('division-operations','DIVOPS','Division Operations','Operational coordination across Dreypella business divisions.','operational','2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z') ON CONFLICT DO NOTHING;
INSERT INTO workforce_positions
(id, position_code, name, title, department_id, supervisor_title, division_scope, sort_order, created_at, updated_at)
VALUES
('coo','EXEC-COO','Chief Operating Officer','Group COO','executive-office','Group CEO','All Dreypella divisions',1,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('personal-assistant','EXEC-PA','AI Personal Assistant','Group CEO Executive Assistant','executive-office','Group CEO','Group Executive Office',2,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('ai-educator','EXEC-EDU','AI Educator','CEO Education & Corporate Learning Advisor','executive-office','Group CEO','Executive development and group learning',3,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('hr','HR-DIR','Human Resources','HR Director','human-resources','Group COO','All Dreypella divisions',4,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('cfo','FIN-CFO','Finance & Accounting','Chief Financial Officer','finance-accounting','Group CEO','All Dreypella divisions',5,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('marketing','MKT-DIR','Marketing','Marketing Director','marketing','Group COO','All Dreypella divisions',6,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('sales','SALES-DIR','Sales','Sales Director','sales','Group COO','All Dreypella divisions',7,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('operations','OPS-DIR','Operations','Operations Director','operations','Group COO','All Dreypella divisions',8,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('strategy','BIZDEV-CSO','Strategy & Research','Chief Strategy Officer','business-development','Group CEO','Group strategy and expansion',9,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('customer','CX-DIR','Customer Relations','Customer Experience Director','customer-relations','Group COO','All customer-facing divisions',10,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('legal','LEGAL-ADV','Legal Advisor','Legal Research & Compliance Advisor','legal-compliance','Group CEO','All Dreypella divisions',11,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('investment','INVEST-ADV','Investment Advisor','Investment Research & Risk Analyst','investment-intelligence','Group CEO','Group treasury and investment research',12,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('research','RESEARCH-ANL','Research Centre','Research Analyst','research-intelligence','Chief Strategy Officer','Group-wide research',13,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('campus','DIV-CAMPUS','Campus Division Coordinator','Division Operations Coordinator','division-operations','Group COO','Dreypella Campus',14,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('cto','TECH-CTO','Chief Technology Officer','Chief Technology Officer','technology','Group CEO','All Dreypella digital platforms',15,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('software-lead','TECH-SWE','Software Engineering Lead','Software Engineering Manager','technology','Chief Technology Officer','Group-wide software projects',16,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('web-developer','TECH-WEB','Web Developer','Web Development Engineer','technology','Software Engineering Lead','Websites and web applications',17,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('mobile-developer','TECH-MOB','Mobile App Developer','Mobile Application Engineer','technology','Software Engineering Lead','Android and iOS applications',18,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('backend-developer','TECH-BACK','Backend & API Developer','Backend Software Engineer','technology','Software Engineering Lead','Group platforms and APIs',19,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('uiux-designer','TECH-UX','UI/UX Designer','User Interface and Experience Designer','technology','Software Engineering Lead','All Dreypella digital products',20,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('qa-engineer','TECH-QA','QA & Testing Engineer','Quality Assurance Engineer','technology','Chief Technology Officer','All technology projects',21,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('devops-engineer','TECH-DEVOPS','DevOps & Infrastructure Engineer','DevOps and Cloud Infrastructure Engineer','technology','Chief Technology Officer','Group hosting and infrastructure',22,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('data-integration','TECH-DATA','Database & Integration Engineer','Data Systems and Integration Engineer','technology','Chief Technology Officer','Group databases and integrations',23,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('innovation-director','INNOV-CIO','Chief Innovation Officer','Chief Innovation Officer','innovation','Group CEO','Group research and technology development',24,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('rd-engineer','INNOV-RD','Research & Development Engineer','R&D Engineer','innovation','Chief Innovation Officer','Technology research and development',25,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('ai-research','INNOV-AI','AI Research Engineer','Artificial Intelligence Research Engineer','innovation','Chief Innovation Officer','Advanced AI research',26,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('robotics-engineer','INNOV-ROB','Robotics & Automation Engineer','Robotics and Automation Engineer','innovation','Chief Innovation Officer','Robotics and physical automation',27,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('hardware-engineer','INNOV-HW','Hardware & Electronics Engineer','Hardware and Electronics Development Engineer','innovation','Chief Innovation Officer','Electronic devices and hardware',28,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('emerging-tech','INNOV-EMERGE','Emerging Technology Researcher','Emerging Technology Research Specialist','innovation','Chief Innovation Officer','Future technology opportunities',29,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('prototype-engineer','INNOV-PROT','Prototype Development Engineer','Prototype and Product Development Engineer','innovation','Chief Innovation Officer','Experimental products and prototypes',30,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('trading-cto','TRADING-CTO','Chief Trading Officer','Chief Trading Officer','financial-trading','Group CEO','Company-approved financial trading',31,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('forex-trader','TRADING-FX','Forex Trader','Foreign Exchange Trader','financial-trading','Chief Trading Officer','CEO-approved currency pairs only',32,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('metals-trader','TRADING-METALS','Metals Trader','Precious Metals Trader','financial-trading','Chief Trading Officer','CEO-approved metals only',33,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('crypto-trader','TRADING-CRYPTO','Cryptocurrency Trader','Digital Asset Trader','financial-trading','Chief Trading Officer','CEO-approved cryptocurrencies only',34,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('stock-trader','TRADING-STOCK','Stock Trader','Equities Trader','financial-trading','Chief Trading Officer','CEO-approved stocks only',35,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('trading-research','TRADING-RESEARCH','Market Research Analyst','Financial Markets Research Analyst','financial-trading','Chief Trading Officer','Approved financial instruments and markets',36,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('trading-risk','TRADING-RISK','Risk Management Officer','Financial Trading Risk Officer','financial-trading','Chief Trading Officer','All trading accounts and strategies',37,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z'),
('trading-performance','TRADING-PERF','Trading Performance Analyst','Trading Performance Analyst','financial-trading','Chief Trading Officer','All trading activity and performance records',38,'2026-11-12T00:00:00.000Z','2026-11-12T00:00:00.000Z') ON CONFLICT DO NOTHING;

INSERT INTO permissions(id,description) VALUES
('departments.read','Read the company department registry.'),
('departments.manage','Create and manage company departments.'),
('workforce.read','Read proposed positions and AI workforce records.'),
('workforce.manage','Manage workforce positions and organizational assignments.'),
('tasks.scope_all','Read tasks across all departments.'),
('tasks.create_all','Create tasks across all departments.'),
('tasks.update_all','Update tasks across all departments.'),
('tasks.update_department','Update tasks within authorised departments.'),
('tasks.assign','Assign and reassign tasks within authorised scope.'),
('departments.manage_members','Manage department memberships and leadership.'),
('workforce.structure.manage','Manage organisational units, authorised posts and reporting structure.'),
('workforce.appointments.manage','Appoint, transfer, promote, suspend and end workforce appointments.'),
('workforce.positions.approve','Approve or reject proposed workforce positions with a recorded reason.')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
ON CONFLICT DO NOTHING;

INSERT INTO organization_units(id,code,name,unit_type,parent_unit_id,status,created_at,updated_at)
VALUES('dreypella-group','DREYPELLA-GROUP','Dreypella Group','group',NULL,'active',now(),now())
ON CONFLICT DO NOTHING;
