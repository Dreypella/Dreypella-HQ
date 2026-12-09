-- PostgreSQL migration 0006: broker controls, risk policies and execution evidence.
-- Mirrors SQLite migrations 018, 020 and 021. This schema does not enable live execution.

CREATE TABLE IF NOT EXISTS trading_broker_connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider IN ('alpaca','oanda')),
  environment TEXT NOT NULL CHECK(environment IN ('paper','live')),
  display_name TEXT NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 120),
  external_account_id TEXT NOT NULL,
  account_currency TEXT NOT NULL CHECK(char_length(account_currency)=3),
  account_type TEXT NOT NULL DEFAULT 'standard' CHECK(account_type IN ('standard','cent','cash','margin','paper')),
  credentials_ciphertext TEXT NOT NULL,
  credentials_iv TEXT NOT NULL,
  credentials_tag TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(status IN ('pending_verification','verified','disabled','error')),
  last_verified_at TIMESTAMPTZ,
  last_error_code TEXT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(provider,environment,external_account_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_connections_status ON trading_broker_connections(status,environment);

CREATE TABLE IF NOT EXISTS trading_risk_policies (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL UNIQUE REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  mode TEXT NOT NULL CHECK(mode IN ('paper','live')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  auto_execute_ai BOOLEAN NOT NULL DEFAULT FALSE,
  max_order_notional NUMERIC(24,8) NOT NULL DEFAULT 0 CHECK(max_order_notional>=0),
  max_daily_loss NUMERIC(24,8) NOT NULL DEFAULT 0 CHECK(max_daily_loss>=0),
  max_open_positions INTEGER NOT NULL DEFAULT 1 CHECK(max_open_positions BETWEEN 1 AND 100),
  risk_per_trade_percent NUMERIC(7,4) NOT NULL DEFAULT 0.5 CHECK(risk_per_trade_percent>0 AND risk_per_trade_percent<=2),
  allowed_markets_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_markets_json)='array'),
  allowed_symbols_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_symbols_json)='array'),
  require_stop_loss BOOLEAN NOT NULL DEFAULT TRUE,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(auto_execute_ai=FALSE OR (mode='live' AND approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS trading_orders (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  risk_policy_id TEXT NOT NULL REFERENCES trading_risk_policies(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','ai_employee','system')),
  actor_id TEXT NOT NULL,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK(side IN ('buy','sell')),
  quantity NUMERIC(24,8) NOT NULL CHECK(quantity>0),
  order_type TEXT NOT NULL CHECK(order_type IN ('market','limit')),
  limit_price NUMERIC(24,8),
  stop_loss NUMERIC(24,8),
  take_profit NUMERIC(24,8),
  estimated_entry NUMERIC(24,8),
  estimated_notional NUMERIC(24,8) NOT NULL CHECK(estimated_notional>0),
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  mode TEXT NOT NULL CHECK(mode IN ('paper','live')),
  status TEXT NOT NULL CHECK(status IN ('pending_approval','approved','rejected','submitted','partially_filled','filled','cancelled','failed')),
  external_order_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  requested_reason TEXT NOT NULL,
  decision_reason TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trading_orders_account_status ON trading_orders(broker_connection_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_trading_orders_day ON trading_orders(mode,created_at);

CREATE TABLE IF NOT EXISTS trading_events (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES trading_orders(id) ON DELETE RESTRICT,
  broker_connection_id TEXT REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','ai_employee','system')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trading_events_order ON trading_events(order_id,occurred_at);

CREATE TABLE IF NOT EXISTS trading_account_snapshots (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_account_id TEXT NOT NULL,
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  balance NUMERIC(24,8) NOT NULL CHECK(balance>=0),
  equity NUMERIC(24,8) NOT NULL CHECK(equity>=0),
  margin_used NUMERIC(24,8) NOT NULL DEFAULT 0 CHECK(margin_used>=0),
  margin_available NUMERIC(24,8) NOT NULL DEFAULT 0 CHECK(margin_available>=0),
  unrealised_pnl NUMERIC(24,8) NOT NULL DEFAULT 0,
  realised_day_pnl NUMERIC(24,8) NOT NULL DEFAULT 0,
  broker_timestamp TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('broker_api','mt4_bridge','mt5_bridge','paper_simulator'))
);
CREATE INDEX IF NOT EXISTS idx_trading_account_snapshots_latest ON trading_account_snapshots(broker_connection_id,broker_timestamp DESC);

CREATE TABLE IF NOT EXISTS trading_positions (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_position_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  side TEXT NOT NULL CHECK(side IN ('long','short')),
  quantity NUMERIC(24,8) NOT NULL CHECK(quantity>0),
  average_entry_price NUMERIC(24,8) NOT NULL CHECK(average_entry_price>0),
  mark_price NUMERIC(24,8) NOT NULL CHECK(mark_price>=0),
  unrealised_pnl NUMERIC(24,8) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  broker_updated_at TIMESTAMPTZ NOT NULL,
  reconciled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','closed','discrepancy')),
  UNIQUE(broker_connection_id,external_position_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_positions_open ON trading_positions(broker_connection_id,status);

CREATE TABLE IF NOT EXISTS trading_execution_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES trading_orders(id) ON DELETE RESTRICT,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  external_order_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('prepared','submitted','acknowledged','partially_filled','filled','rejected','unknown')),
  last_error_code TEXT,
  submitted_at TIMESTAMPTZ,
  reconciled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trading_execution_attempts_order ON trading_execution_attempts(order_id,status);

CREATE TABLE IF NOT EXISTS trading_fills (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES trading_orders(id) ON DELETE RESTRICT,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_fill_id TEXT NOT NULL,
  quantity NUMERIC(24,8) NOT NULL CHECK(quantity>0),
  price NUMERIC(24,8) NOT NULL CHECK(price>0),
  fee NUMERIC(24,8) NOT NULL DEFAULT 0 CHECK(fee>=0),
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  filled_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  UNIQUE(broker_connection_id,external_fill_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_fills_order ON trading_fills(order_id,filled_at);

CREATE TABLE IF NOT EXISTS trading_risk_halts (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  reason_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  triggered_by TEXT NOT NULL,
  triggered_at TIMESTAMPTZ NOT NULL,
  cleared_by TEXT,
  cleared_at TIMESTAMPTZ,
  clear_reason TEXT,
  CHECK((cleared_at IS NULL AND cleared_by IS NULL) OR (cleared_at IS NOT NULL AND cleared_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_trading_risk_halts_active ON trading_risk_halts(broker_connection_id,cleared_at);

CREATE OR REPLACE FUNCTION dreypella_reject_trading_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Trading audit events are immutable.' USING ERRCODE='55000'; END;
$$;
DROP TRIGGER IF EXISTS prevent_trading_event_update ON trading_events;
CREATE TRIGGER prevent_trading_event_update BEFORE UPDATE ON trading_events FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_event_mutation();
DROP TRIGGER IF EXISTS prevent_trading_event_delete ON trading_events;
CREATE TRIGGER prevent_trading_event_delete BEFORE DELETE ON trading_events FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_event_mutation();
DROP TRIGGER IF EXISTS prevent_trading_fill_update ON trading_fills;
CREATE TRIGGER prevent_trading_fill_update BEFORE UPDATE ON trading_fills FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_event_mutation();
DROP TRIGGER IF EXISTS prevent_trading_fill_delete ON trading_fills;
CREATE TRIGGER prevent_trading_fill_delete BEFORE DELETE ON trading_fills FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_event_mutation();

INSERT INTO permissions(id,description) VALUES
('trading.read','Read broker connections, trading policies, orders and trade audit.'),
('trading.brokers.manage','Create, verify, disable and rotate broker trading API connections.'),
('trading.risk.manage','Configure account-level trading risk policies and automation mandates.'),
('trading.orders.create','Submit trade proposals and paper/live orders within approved policies.'),
('trading.orders.approve','Approve or reject live trade proposals.'),
('trading.live.manage','Activate or disable live trading mandates and emergency kill switches.')
ON CONFLICT(id) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions WHERE id LIKE 'trading.%'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,now() FROM permissions
WHERE id IN ('trading.read','trading.risk.manage','trading.live.manage')
ON CONFLICT DO NOTHING;

DELETE FROM role_permissions
WHERE role_id='ceo' AND permission_id IN ('trading.live.manage','trading.orders.approve');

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
  ) THEN RAISE EXCEPTION 'Founder Authority permissions are restricted to governance and approved trading oversight.' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
