-- PostgreSQL migration 0019: investment intelligence, research evidence and decision governance.
-- Research and recommendations are not broker orders; execution remains in the Trading Department.

CREATE TABLE IF NOT EXISTS investment_assets (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 180),
  asset_class TEXT NOT NULL CHECK(asset_class IN ('equity','forex','metal','crypto','fixed_income','fund','commodity','other')),
  exchange_code TEXT NOT NULL DEFAULT '',
  market_region TEXT NOT NULL DEFAULT '',
  quote_currency CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','watch_only','suspended','delisted')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(symbol,exchange_code,asset_class)
);
CREATE INDEX IF NOT EXISTS idx_investment_assets_class_status ON investment_assets(asset_class,status);

CREATE TABLE IF NOT EXISTS investment_watchlists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','department','group')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_investment_watchlists_owner ON investment_watchlists(owner_id,status);

CREATE TABLE IF NOT EXISTS investment_watchlist_items (
  watchlist_id TEXT NOT NULL REFERENCES investment_watchlists(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  added_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  added_at TIMESTAMPTZ NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(watchlist_id,asset_id)
);

CREATE TABLE IF NOT EXISTS investment_market_observations (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  source_code TEXT NOT NULL,
  source_reference TEXT,
  price NUMERIC(28,10) NOT NULL CHECK(price>=0),
  quote_currency CHAR(3) NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  stale_after TIMESTAMPTZ NOT NULL,
  raw_evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(raw_evidence_json)='object'),
  recorded_at TIMESTAMPTZ NOT NULL,
  CHECK(stale_after>=observed_at)
);
CREATE INDEX IF NOT EXISTS idx_investment_observations_asset_time ON investment_market_observations(asset_id,observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_investment_observations_stale ON investment_market_observations(stale_after);

CREATE TABLE IF NOT EXISTS investment_research_notes (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  thesis TEXT NOT NULL CHECK(char_length(btrim(thesis)) BETWEEN 1 AND 20000),
  fundamental_analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(fundamental_analysis_json)='object'),
  technical_analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(technical_analysis_json)='object'),
  risk_analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(risk_analysis_json)='object'),
  source_evidence_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(source_evidence_json)='array'),
  data_as_of TIMESTAMPTZ,
  confidence NUMERIC(5,2) CHECK(confidence BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','under_review','approved','rejected','archived')),
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_investment_research_asset_status ON investment_research_notes(asset_id,status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_investment_research_author ON investment_research_notes(author_id,created_at DESC);

CREATE TABLE IF NOT EXISTS investment_valuations (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  research_note_id TEXT REFERENCES investment_research_notes(id) ON DELETE RESTRICT,
  methodology TEXT NOT NULL,
  fair_value NUMERIC(28,10) NOT NULL CHECK(fair_value>=0),
  valuation_currency CHAR(3) NOT NULL,
  assumptions_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(assumptions_json)='object'),
  source_evidence_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(source_evidence_json)='array'),
  data_as_of TIMESTAMPTZ NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_investment_valuations_asset_date ON investment_valuations(asset_id,data_as_of DESC);

CREATE TABLE IF NOT EXISTS investment_decisions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  research_note_id TEXT REFERENCES investment_research_notes(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('buy','sell','hold','avoid','monitor')),
  risk_level TEXT NOT NULL CHECK(risk_level IN ('low','moderate','high','critical')),
  proposed_amount NUMERIC(28,2) CHECK(proposed_amount IS NULL OR proposed_amount>0),
  currency CHAR(3),
  rationale TEXT NOT NULL CHECK(char_length(btrim(rationale)) BETWEEN 1 AND 10000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_approval','approved','rejected','monitoring','closed')),
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  decision_reason TEXT NOT NULL DEFAULT '',
  execution_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((proposed_amount IS NULL AND currency IS NULL) OR (proposed_amount IS NOT NULL AND currency IS NOT NULL)),
  CHECK(status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_investment_decisions_status ON investment_decisions(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_investment_decisions_asset ON investment_decisions(asset_id,created_at DESC);

CREATE TABLE IF NOT EXISTS investment_portfolio_positions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES investment_assets(id) ON DELETE RESTRICT,
  broker_connection_id TEXT REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_account_reference TEXT NOT NULL DEFAULT '',
  external_position_reference TEXT NOT NULL DEFAULT '',
  quantity NUMERIC(28,10) NOT NULL,
  average_cost NUMERIC(28,10),
  market_value NUMERIC(28,2),
  currency CHAR(3) NOT NULL,
  reconciliation_status TEXT NOT NULL DEFAULT 'pending' CHECK(reconciliation_status IN ('pending','matched','mismatch','unavailable')),
  as_of TIMESTAMPTZ NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence_json)='object'),
  UNIQUE(broker_connection_id,external_position_reference)
);
CREATE INDEX IF NOT EXISTS idx_investment_positions_asset_date ON investment_portfolio_positions(asset_id,as_of DESC);
CREATE INDEX IF NOT EXISTS idx_investment_positions_reconciliation ON investment_portfolio_positions(reconciliation_status,as_of DESC);

INSERT INTO permissions(id,description) VALUES
('investment.intelligence.read','Read investment watchlists, market evidence, research and portfolio intelligence.'),
('investment.intelligence.manage','Manage investment assets, watchlists, research and valuation records.'),
('investment.intelligence.approve','Review and approve investment recommendations within the human approval policy.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
WHERE id IN ('investment.intelligence.read','investment.intelligence.manage','investment.intelligence.approve')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $investment_founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read','ai.voice.read',
    'investment.intelligence.read',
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
$investment_founder_guard$;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','investment.intelligence.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='investment.intelligence.read')
ON CONFLICT DO NOTHING;
