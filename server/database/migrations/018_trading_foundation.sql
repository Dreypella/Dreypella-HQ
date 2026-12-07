-- Trading foundation: broker connections, risk mandates, orders and immutable audit.
-- Broker secrets are AES-256-GCM encrypted by the application; never store passwords or withdrawal credentials.
INSERT OR IGNORE INTO permissions(id,description) VALUES
 ('trading.read','Read broker connections, trading policies, orders and trade audit.'),
 ('trading.brokers.manage','Create, verify, disable and rotate broker trading API connections.'),
 ('trading.risk.manage','Configure account-level trading risk policies and automation mandates.'),
 ('trading.orders.create','Submit trade proposals and paper/live orders within approved policies.'),
 ('trading.orders.approve','Approve or reject live trade proposals.'),
 ('trading.live.manage','Activate or disable live trading mandates and emergency kill switches.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions WHERE id GLOB 'trading.*';

-- Founder Authority has visibility, not trading or execution authority.
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation;
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority'
 AND NEW.permission_id NOT IN (
  'founder.authority.read','dashboard.read','tasks.read','departments.read',
  'workforce.read','workspace.read','hq.approvals.read','hq.notifications.read',
  'hq.audit.read','ai.policies.read','security.audit.read',
  'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
  'workspace.marketing.read','workspace.hr.read','workspace.projects.read',
  'workspace.research.read','workspace.reports.read','workspace.company-memory.read',
  'workspace.investment.read','workspace.legal-compliance.read',
  'workspace.business-divisions.read','workspace.operations.read',
  'workspace.customer-relations.read','trading.read'
 )
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to read-only oversight.'); END;

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
VALUES('founder_authority','trading.read',strftime('%Y-%m-%dT%H:%M:%fZ','now'));

CREATE TABLE IF NOT EXISTS trading_broker_connections (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL CHECK(provider IN ('alpaca','oanda')),
 environment TEXT NOT NULL CHECK(environment IN ('paper','live')),
 display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120),
 external_account_id TEXT NOT NULL,
 account_currency TEXT NOT NULL CHECK(length(account_currency)=3),
 account_type TEXT NOT NULL DEFAULT 'standard' CHECK(account_type IN ('standard','cent','cash','margin','paper')),
 credentials_ciphertext TEXT NOT NULL,
 credentials_iv TEXT NOT NULL,
 credentials_tag TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(status IN ('pending_verification','verified','disabled','error')),
 last_verified_at TEXT,
 last_error_code TEXT,
 created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(provider,environment,external_account_id)
);

CREATE TABLE IF NOT EXISTS trading_risk_policies (
 id TEXT PRIMARY KEY,
 broker_connection_id TEXT NOT NULL UNIQUE REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
 mode TEXT NOT NULL CHECK(mode IN ('paper','live')),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 auto_execute_ai INTEGER NOT NULL DEFAULT 0 CHECK(auto_execute_ai IN (0,1)),
 max_order_notional REAL NOT NULL DEFAULT 0 CHECK(max_order_notional>=0),
 max_daily_loss REAL NOT NULL DEFAULT 0 CHECK(max_daily_loss>=0),
 max_open_positions INTEGER NOT NULL DEFAULT 1 CHECK(max_open_positions BETWEEN 1 AND 100),
 risk_per_trade_percent REAL NOT NULL DEFAULT 0.5 CHECK(risk_per_trade_percent>0 AND risk_per_trade_percent<=2),
 allowed_markets_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allowed_markets_json)),
 allowed_symbols_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allowed_symbols_json)),
 require_stop_loss INTEGER NOT NULL DEFAULT 1 CHECK(require_stop_loss IN (0,1)),
 approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
 approved_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK(auto_execute_ai=0 OR (enabled=1 AND mode='live' AND approved_by IS NOT NULL AND approved_at IS NOT NULL))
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
 quantity REAL NOT NULL CHECK(quantity>0),
 order_type TEXT NOT NULL CHECK(order_type IN ('market','limit')),
 limit_price REAL,
 stop_loss REAL,
 take_profit REAL,
 estimated_entry REAL,
 estimated_notional REAL NOT NULL CHECK(estimated_notional>0),
 currency TEXT NOT NULL CHECK(length(currency)=3),
 mode TEXT NOT NULL CHECK(mode IN ('paper','live')),
 status TEXT NOT NULL CHECK(status IN ('pending_approval','approved','rejected','submitted','partially_filled','filled','cancelled','failed')),
 external_order_id TEXT,
 idempotency_key TEXT NOT NULL UNIQUE,
 requested_reason TEXT NOT NULL,
 decision_reason TEXT,
 reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
 reviewed_at TEXT,
 submitted_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_events (
 id TEXT PRIMARY KEY,
 order_id TEXT REFERENCES trading_orders(id) ON DELETE RESTRICT,
 broker_connection_id TEXT REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
 actor_type TEXT NOT NULL CHECK(actor_type IN ('human','ai_employee','system')),
 actor_id TEXT NOT NULL,
 event_type TEXT NOT NULL,
 details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
 occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trading_connections_status ON trading_broker_connections(status,environment);
CREATE INDEX IF NOT EXISTS idx_trading_orders_account_status ON trading_orders(broker_connection_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_trading_orders_day ON trading_orders(mode,created_at);
CREATE INDEX IF NOT EXISTS idx_trading_events_order ON trading_events(order_id,occurred_at);

CREATE TRIGGER IF NOT EXISTS prevent_trading_event_update
BEFORE UPDATE ON trading_events BEGIN SELECT RAISE(ABORT,'Trading events are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_trading_event_delete
BEFORE DELETE ON trading_events BEGIN SELECT RAISE(ABORT,'Trading events are immutable.'); END;
