-- PostgreSQL migration 0022: treasury, FX evidence, budgets, payables and receivables.
-- Payment records are requests and reconciliation evidence; no bank transfer is executed by this schema.

CREATE TABLE IF NOT EXISTS finance_fx_rates (
  id TEXT PRIMARY KEY,
  base_currency CHAR(3) NOT NULL,
  quote_currency CHAR(3) NOT NULL,
  rate NUMERIC(28,12) NOT NULL CHECK(rate>0),
  source_code TEXT NOT NULL,
  source_reference TEXT,
  observed_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence_json)='object'),
  CHECK(base_currency<>quote_currency),
  CHECK(expires_at>=observed_at)
);
CREATE INDEX IF NOT EXISTS idx_finance_fx_pair_time ON finance_fx_rates(base_currency,quote_currency,observed_at DESC);

CREATE TABLE IF NOT EXISTS finance_fx_conversions (
  id TEXT PRIMARY KEY,
  conversion_code TEXT NOT NULL UNIQUE,
  source_account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  target_account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  fx_rate_id TEXT NOT NULL REFERENCES finance_fx_rates(id) ON DELETE RESTRICT,
  source_currency CHAR(3) NOT NULL,
  target_currency CHAR(3) NOT NULL,
  source_amount_minor_units BIGINT NOT NULL CHECK(source_amount_minor_units>0),
  target_amount_minor_units BIGINT NOT NULL CHECK(target_amount_minor_units>0),
  exchange_rate NUMERIC(28,12) NOT NULL CHECK(exchange_rate>0),
  fee_minor_units BIGINT NOT NULL DEFAULT 0 CHECK(fee_minor_units>=0),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK(status IN ('pending_approval','approved','rejected','executed','failed','reversed')),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  external_reference TEXT,
  decision_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  CHECK(source_currency<>target_currency),
  CHECK(source_account_code<>target_account_code),
  CHECK(status NOT IN ('approved','executed','reversed') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK(status<>'executed' OR (executed_at IS NOT NULL AND external_reference IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_finance_fx_conversions_status ON finance_fx_conversions(status,created_at DESC);

CREATE TABLE IF NOT EXISTS finance_treasury_snapshots (
  id TEXT PRIMARY KEY,
  account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  currency CHAR(3) NOT NULL,
  balance_minor_units BIGINT NOT NULL,
  source_code TEXT NOT NULL,
  source_reference TEXT,
  as_of TIMESTAMPTZ NOT NULL,
  reconciliation_status TEXT NOT NULL DEFAULT 'pending' CHECK(reconciliation_status IN ('pending','matched','mismatch','unavailable')),
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence_json)='object'),
  recorded_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_finance_treasury_account_time ON finance_treasury_snapshots(account_code,as_of DESC);
CREATE INDEX IF NOT EXISTS idx_finance_treasury_reconciliation ON finance_treasury_snapshots(reconciliation_status,as_of DESC);

CREATE TABLE IF NOT EXISTS finance_budgets (
  id TEXT PRIMARY KEY,
  budget_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_approval','approved','rejected','closed')),
  owner_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  approval_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(period_end>=period_start),
  CHECK(status<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_finance_budgets_period_status ON finance_budgets(period_start,period_end,status);

CREATE TABLE IF NOT EXISTS finance_budget_lines (
  id TEXT PRIMARY KEY,
  budget_id TEXT NOT NULL REFERENCES finance_budgets(id) ON DELETE RESTRICT,
  category_code TEXT NOT NULL,
  account_code TEXT REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  description TEXT NOT NULL DEFAULT '',
  currency CHAR(3) NOT NULL,
  budgeted_minor_units BIGINT NOT NULL CHECK(budgeted_minor_units>=0),
  actual_minor_units BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(budget_id,category_code,account_code)
);
CREATE INDEX IF NOT EXISTS idx_finance_budget_lines_budget ON finance_budget_lines(budget_id,category_code);

CREATE TABLE IF NOT EXISTS finance_payables (
  id TEXT PRIMARY KEY,
  supplier_name TEXT NOT NULL,
  invoice_reference TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_minor_units BIGINT NOT NULL CHECK(amount_minor_units>0),
  currency CHAR(3) NOT NULL,
  invoice_date DATE,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'unapproved' CHECK(status IN ('unapproved','approved','part_paid','paid','disputed','cancelled')),
  journal_entry_id TEXT REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(supplier_name,invoice_reference,currency),
  CHECK(status NOT IN ('approved','part_paid','paid') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_finance_payables_status_due ON finance_payables(status,due_date);

CREATE TABLE IF NOT EXISTS finance_receivables (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  invoice_reference TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_minor_units BIGINT NOT NULL CHECK(amount_minor_units>0),
  currency CHAR(3) NOT NULL,
  invoice_date DATE,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','part_paid','paid','overdue','disputed','written_off')),
  journal_entry_id TEXT REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(customer_name,invoice_reference,currency)
);
CREATE INDEX IF NOT EXISTS idx_finance_receivables_status_due ON finance_receivables(status,due_date);

CREATE TABLE IF NOT EXISTS finance_payment_requests (
  id TEXT PRIMARY KEY,
  request_code TEXT NOT NULL UNIQUE,
  payable_id TEXT REFERENCES finance_payables(id) ON DELETE RESTRICT,
  payee_name TEXT NOT NULL,
  amount_minor_units BIGINT NOT NULL CHECK(amount_minor_units>0),
  currency CHAR(3) NOT NULL,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK(status IN ('pending_approval','approved','rejected','queued','submitted','confirmed','failed','cancelled')),
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  approval_reason TEXT NOT NULL DEFAULT '',
  payment_provider TEXT NOT NULL DEFAULT 'manual',
  payment_reference TEXT,
  submitted_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  failure_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status NOT IN ('approved','queued','submitted','confirmed') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK(status<>'confirmed' OR (payment_reference IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_finance_payment_requests_status ON finance_payment_requests(status,created_at DESC);

CREATE TABLE IF NOT EXISTS finance_treasury_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_finance_treasury_events_subject ON finance_treasury_events(subject_type,subject_id,occurred_at DESC);

CREATE OR REPLACE FUNCTION dreypella_reject_finance_treasury_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $treasury_event$
BEGIN
  RAISE EXCEPTION 'Finance treasury audit events are immutable.' USING ERRCODE='55000';
END;
$treasury_event$;
DROP TRIGGER IF EXISTS prevent_finance_treasury_event_update ON finance_treasury_events;
CREATE TRIGGER prevent_finance_treasury_event_update BEFORE UPDATE ON finance_treasury_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_treasury_event_mutation();
DROP TRIGGER IF EXISTS prevent_finance_treasury_event_delete ON finance_treasury_events;
CREATE TRIGGER prevent_finance_treasury_event_delete BEFORE DELETE ON finance_treasury_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_treasury_event_mutation();

INSERT INTO permissions(id,description) VALUES
('finance.treasury.read','Read treasury balances, cash positions, budgets and settlement status.'),
('finance.treasury.manage','Manage treasury snapshots, budgets, payables and receivables.'),
('finance.fx.manage','Manage sourced foreign-exchange rates and conversion proposals.'),
('finance.payments.approve','Approve payment requests; does not itself transmit a payment.')
ON CONFLICT(id) DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
WHERE id IN ('finance.treasury.read','finance.treasury.manage','finance.fx.manage','finance.payments.approve')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $treasury_founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read','ai.voice.read',
    'investment.intelligence.read','technology.read','sales.crm.read','marketing.campaigns.read',
    'operations.read','customer.cases.read','legal.matters.read','research.read','business-development.read',
    'finance.treasury.read',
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
$treasury_founder_guard$;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','finance.treasury.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='finance.treasury.read')
ON CONFLICT DO NOTHING;
