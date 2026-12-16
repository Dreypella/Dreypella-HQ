-- PostgreSQL migration 0021: domain-specific operating records for core corporate departments.
-- Sensitive HR records are separately permissioned; event history is append-only.

CREATE TABLE IF NOT EXISTS sales_contacts (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 180),
  organisation_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'lead' CHECK(status IN ('lead','qualified','customer','inactive','do_not_contact')),
  consent_status TEXT NOT NULL DEFAULT 'unknown' CHECK(consent_status IN ('unknown','consented','withdrawn')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_contacts_owner_status ON sales_contacts(owner_id,status);

CREATE TABLE IF NOT EXISTS sales_opportunities (
  id TEXT PRIMARY KEY,
  opportunity_code TEXT NOT NULL UNIQUE,
  contact_id TEXT REFERENCES sales_contacts(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 180),
  stage TEXT NOT NULL DEFAULT 'lead' CHECK(stage IN ('lead','qualified','proposal','negotiation','won','lost')),
  amount NUMERIC(28,2) CHECK(amount IS NULL OR amount>0),
  currency CHAR(3),
  probability NUMERIC(5,2) CHECK(probability BETWEEN 0 AND 100),
  expected_close_date DATE,
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  loss_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((amount IS NULL AND currency IS NULL) OR (amount IS NOT NULL AND currency IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_sales_opportunities_stage_close ON sales_opportunities(stage,expected_close_date);
CREATE INDEX IF NOT EXISTS idx_sales_opportunities_owner ON sales_opportunities(owner_id,stage);

CREATE TABLE IF NOT EXISTS sales_activities (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES sales_contacts(id) ON DELETE RESTRICT,
  opportunity_id TEXT REFERENCES sales_opportunities(id) ON DELETE RESTRICT,
  activity_type TEXT NOT NULL CHECK(activity_type IN ('call','email','meeting','follow_up','proposal','note')),
  subject TEXT NOT NULL CHECK(char_length(btrim(subject)) BETWEEN 1 AND 180),
  notes TEXT NOT NULL DEFAULT '',
  assigned_to TEXT REFERENCES users(id) ON DELETE RESTRICT,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK(contact_id IS NOT NULL OR opportunity_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_sales_activities_assignee_due ON sales_activities(assigned_to,due_at,completed_at);

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id TEXT PRIMARY KEY,
  campaign_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 180),
  objective TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL CHECK(channel IN ('social_media','email','events','search','partnerships','other')),
  campaign_type TEXT NOT NULL DEFAULT 'brand_awareness',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','planned','active','paused','completed','cancelled')),
  budget NUMERIC(28,2) CHECK(budget IS NULL OR budget>=0),
  currency CHAR(3),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((budget IS NULL AND currency IS NULL) OR (budget IS NOT NULL AND currency IS NOT NULL)),
  CHECK(ends_at IS NULL OR starts_at IS NULL OR ends_at>=starts_at)
);
CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_status_dates ON marketing_campaigns(status,starts_at,ends_at);

CREATE TABLE IF NOT EXISTS marketing_campaign_metrics (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES marketing_campaigns(id) ON DELETE RESTRICT,
  metric_date DATE NOT NULL,
  metric_name TEXT NOT NULL,
  metric_value NUMERIC(28,6) NOT NULL,
  unit TEXT NOT NULL DEFAULT 'count',
  source_code TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence_json)='object'),
  UNIQUE(campaign_id,metric_date,metric_name,source_code)
);
CREATE INDEX IF NOT EXISTS idx_marketing_metrics_campaign_date ON marketing_campaign_metrics(campaign_id,metric_date DESC);

CREATE TABLE IF NOT EXISTS hr_employee_records (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  employee_number TEXT NOT NULL UNIQUE,
  legal_name TEXT NOT NULL CHECK(char_length(btrim(legal_name)) BETWEEN 1 AND 180),
  employment_type TEXT NOT NULL CHECK(employment_type IN ('full_time','part_time','contractor','intern','temporary')),
  department_id TEXT REFERENCES departments(id) ON DELETE RESTRICT,
  position_id TEXT REFERENCES workforce_positions(id) ON DELETE RESTRICT,
  employment_status TEXT NOT NULL DEFAULT 'pending' CHECK(employment_status IN ('pending','active','suspended','on_leave','offboarding','terminated')),
  start_date DATE,
  end_date DATE,
  manager_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(end_date IS NULL OR start_date IS NULL OR end_date>=start_date)
);
CREATE INDEX IF NOT EXISTS idx_hr_employee_records_department_status ON hr_employee_records(department_id,employment_status);

CREATE TABLE IF NOT EXISTS hr_leave_requests (
  id TEXT PRIMARY KEY,
  employee_record_id TEXT NOT NULL REFERENCES hr_employee_records(id) ON DELETE RESTRICT,
  leave_type TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  CHECK(end_date>=start_date),
  CHECK(status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_requests_employee_dates ON hr_leave_requests(employee_record_id,start_date,end_date);

CREATE TABLE IF NOT EXISTS hr_performance_reviews (
  id TEXT PRIMARY KEY,
  employee_record_id TEXT NOT NULL REFERENCES hr_employee_records(id) ON DELETE RESTRICT,
  reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  rating NUMERIC(4,2) CHECK(rating BETWEEN 0 AND 100),
  objectives_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(objectives_json)='array'),
  feedback TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','acknowledged','finalised')),
  finalised_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK(period_end>=period_start),
  CHECK(status<>'finalised' OR finalised_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_hr_reviews_employee_period ON hr_performance_reviews(employee_record_id,period_start DESC);

CREATE TABLE IF NOT EXISTS hr_training_records (
  id TEXT PRIMARY KEY,
  employee_record_id TEXT NOT NULL REFERENCES hr_employee_records(id) ON DELETE RESTRICT,
  course_name TEXT NOT NULL,
  provider_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','in_progress','completed','failed','cancelled')),
  starts_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  evidence_object_key TEXT,
  recorded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_training_employee_status ON hr_training_records(employee_record_id,status);

CREATE TABLE IF NOT EXISTS hr_recruitment_candidates (
  id TEXT PRIMARY KEY,
  candidate_name TEXT NOT NULL,
  contact_email TEXT NOT NULL DEFAULT '',
  position_id TEXT REFERENCES workforce_positions(id) ON DELETE RESTRICT,
  stage TEXT NOT NULL DEFAULT 'applied' CHECK(stage IN ('applied','screening','interview','assessment','offer','hired','rejected','withdrawn')),
  source TEXT NOT NULL DEFAULT '',
  private_notes TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_candidates_stage ON hr_recruitment_candidates(stage,created_at DESC);

CREATE TABLE IF NOT EXISTS operations_processes (
  id TEXT PRIMARY KEY,
  process_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  department_id TEXT REFERENCES departments(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','under_review','retired')),
  sla_minutes INTEGER CHECK(sla_minutes IS NULL OR sla_minutes>0),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_operations_processes_status ON operations_processes(status,department_id);

CREATE TABLE IF NOT EXISTS operations_incidents (
  id TEXT PRIMARY KEY,
  incident_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK(severity IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','mitigating','resolved','closed')),
  process_id TEXT REFERENCES operations_processes(id) ON DELETE RESTRICT,
  assigned_to TEXT REFERENCES users(id) ON DELETE RESTRICT,
  opened_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  CHECK(resolved_at IS NULL OR resolved_at>=opened_at)
);
CREATE INDEX IF NOT EXISTS idx_operations_incidents_status ON operations_incidents(status,severity,opened_at DESC);

CREATE TABLE IF NOT EXISTS operations_assets (
  id TEXT PRIMARY KEY,
  asset_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  owner_department TEXT NOT NULL,
  custodian_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','maintenance','lost','retired')),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(metadata_json)='object'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_cases (
  id TEXT PRIMARY KEY,
  case_code TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  contact_reference TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL CHECK(channel IN ('email','phone','chat','social_media','in_person')),
  case_type TEXT NOT NULL CHECK(case_type IN ('complaint','inquiry','refund','technical','support','feedback')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting_customer','waiting_internal','resolved','closed')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assigned_to TEXT REFERENCES users(id) ON DELETE RESTRICT,
  response_due_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_cases_status_due ON customer_cases(status,priority,response_due_at);
CREATE INDEX IF NOT EXISTS idx_customer_cases_assignee ON customer_cases(assigned_to,status);

CREATE TABLE IF NOT EXISTS customer_case_messages (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES customer_cases(id) ON DELETE RESTRICT,
  author_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  message_type TEXT NOT NULL CHECK(message_type IN ('internal_note','customer_message','system')),
  body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 10000),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_case_messages_case ON customer_case_messages(case_id,created_at);

CREATE TABLE IF NOT EXISTS legal_matters (
  id TEXT PRIMARY KEY,
  matter_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  matter_type TEXT NOT NULL CHECK(matter_type IN ('contract','compliance','regulatory_filing','license','tax','dispute','other')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','review','awaiting_external','approved','closed','on_hold')),
  risk_level TEXT NOT NULL DEFAULT 'medium' CHECK(risk_level IN ('low','medium','high','critical')),
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  external_counsel TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_legal_matters_status_risk ON legal_matters(status,risk_level);

CREATE TABLE IF NOT EXISTS legal_documents (
  id TEXT PRIMARY KEY,
  matter_id TEXT NOT NULL REFERENCES legal_matters(id) ON DELETE RESTRICT,
  document_type TEXT NOT NULL,
  document_name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK(version_number>0),
  checksum_sha256 CHAR(64) NOT NULL,
  access_classification TEXT NOT NULL DEFAULT 'confidential' CHECK(access_classification IN ('internal','confidential','restricted')),
  uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  uploaded_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_legal_documents_matter ON legal_documents(matter_id,uploaded_at DESC);

CREATE TABLE IF NOT EXISTS legal_deadlines (
  id TEXT PRIMARY KEY,
  matter_id TEXT NOT NULL REFERENCES legal_matters(id) ON DELETE RESTRICT,
  deadline_type TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed','missed','waived')),
  completed_at TIMESTAMPTZ,
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_legal_deadlines_due ON legal_deadlines(status,due_at);

CREATE TABLE IF NOT EXISTS research_projects (
  id TEXT PRIMARY KEY,
  project_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  research_question TEXT NOT NULL,
  department_scope TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','active','under_review','completed','archived')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS research_sources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK(source_type IN ('web','document','dataset','interview','market_feed','other')),
  title TEXT NOT NULL,
  source_uri TEXT,
  publisher TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  retrieved_at TIMESTAMPTZ NOT NULL,
  reliability_rating NUMERIC(5,2) CHECK(reliability_rating BETWEEN 0 AND 100),
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence_json)='object')
);
CREATE INDEX IF NOT EXISTS idx_research_sources_project ON research_sources(project_id,retrieved_at DESC);

CREATE TABLE IF NOT EXISTS research_findings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE RESTRICT,
  finding TEXT NOT NULL CHECK(char_length(btrim(finding)) BETWEEN 1 AND 12000),
  limitations TEXT NOT NULL DEFAULT '',
  source_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(source_ids_json)='array'),
  confidence NUMERIC(5,2) CHECK(confidence BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','under_review','approved','rejected')),
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS business_partners (
  id TEXT PRIMARY KEY,
  partner_code TEXT NOT NULL UNIQUE,
  legal_name TEXT NOT NULL,
  trading_name TEXT NOT NULL DEFAULT '',
  partner_type TEXT NOT NULL CHECK(partner_type IN ('supplier','distributor','technology','logistics','financial','telecom','other')),
  status TEXT NOT NULL DEFAULT 'prospect' CHECK(status IN ('prospect','due_diligence','negotiation','active','suspended','terminated')),
  country_code CHAR(2) NOT NULL DEFAULT 'NG',
  website TEXT,
  due_diligence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(due_diligence_json)='object'),
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_business_partners_status_type ON business_partners(status,partner_type);

CREATE TABLE IF NOT EXISTS business_proposals (
  id TEXT PRIMARY KEY,
  proposal_code TEXT NOT NULL UNIQUE,
  partner_id TEXT REFERENCES business_partners(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  scope TEXT NOT NULL,
  proposed_value NUMERIC(28,2) CHECK(proposed_value IS NULL OR proposed_value>=0),
  currency CHAR(3),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','internal_review','pending_partner','approved','rejected','signed','expired')),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((proposed_value IS NULL AND currency IS NULL) OR (proposed_value IS NOT NULL AND currency IS NOT NULL)),
  CHECK(status NOT IN ('approved','signed') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS department_operating_events (
  id TEXT PRIMARY KEY,
  department_code TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_department_operating_events_subject ON department_operating_events(department_code,subject_type,subject_id,occurred_at DESC);

CREATE OR REPLACE FUNCTION dreypella_reject_department_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $department_event$
BEGIN
  RAISE EXCEPTION 'Department operating audit events are immutable.' USING ERRCODE='55000';
END;
$department_event$;
DROP TRIGGER IF EXISTS prevent_department_operating_event_update ON department_operating_events;
CREATE TRIGGER prevent_department_operating_event_update BEFORE UPDATE ON department_operating_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_department_event_mutation();
DROP TRIGGER IF EXISTS prevent_department_operating_event_delete ON department_operating_events;
CREATE TRIGGER prevent_department_operating_event_delete BEFORE DELETE ON department_operating_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_department_event_mutation();

INSERT INTO permissions(id,description) VALUES
('sales.crm.read','Read authorised Sales CRM contacts, opportunities and activities.'),
('sales.crm.manage','Manage Sales CRM contacts, opportunities and activities.'),
('marketing.campaigns.read','Read marketing campaigns and sourced performance metrics.'),
('marketing.campaigns.manage','Manage marketing campaigns and performance evidence.'),
('hr.records.read','Read authorised employee lifecycle and HR records.'),
('hr.records.manage','Manage employee lifecycle, leave, performance and recruitment records.'),
('hr.records.approve','Approve HR actions within the human employment approval policy.'),
('operations.read','Read operations processes, incidents and assets.'),
('operations.manage','Manage operations processes, incidents and assets.'),
('customer.cases.read','Read customer support cases and correspondence.'),
('customer.cases.manage','Manage customer support cases and correspondence.'),
('legal.matters.read','Read authorised legal matters, documents and deadlines.'),
('legal.matters.manage','Manage legal matter metadata, document records and deadlines.'),
('research.read','Read research projects, source evidence and findings.'),
('research.manage','Manage research projects, source evidence and findings.'),
('business-development.read','Read business partners and proposals.'),
('business-development.manage','Manage business partner due diligence and proposals.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions WHERE id IN (
 'sales.crm.read','sales.crm.manage','marketing.campaigns.read','marketing.campaigns.manage',
 'hr.records.read','hr.records.manage','hr.records.approve','operations.read','operations.manage',
 'customer.cases.read','customer.cases.manage','legal.matters.read','legal.matters.manage',
 'research.read','research.manage','business-development.read','business-development.manage'
)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $department_founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read','ai.voice.read',
    'investment.intelligence.read','technology.read','sales.crm.read','marketing.campaigns.read',
    'operations.read','customer.cases.read','legal.matters.read','research.read','business-development.read',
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
$department_founder_guard$;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,now() FROM permissions
WHERE id IN ('sales.crm.read','marketing.campaigns.read','operations.read','customer.cases.read','legal.matters.read','research.read','business-development.read')
ON CONFLICT DO NOTHING;
