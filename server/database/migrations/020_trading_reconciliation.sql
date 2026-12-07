-- Persist broker reconciliation evidence and execution lifecycle records.
-- These tables do not enable order transmission; they provide the durable evidence
-- required before the execution gate can be safely opened.
CREATE TABLE IF NOT EXISTS trading_account_snapshots (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_account_id TEXT NOT NULL,
  currency TEXT NOT NULL CHECK(length(currency)=3),
  balance REAL NOT NULL CHECK(balance>=0),
  equity REAL NOT NULL CHECK(equity>=0),
  margin_used REAL NOT NULL DEFAULT 0 CHECK(margin_used>=0),
  margin_available REAL NOT NULL DEFAULT 0 CHECK(margin_available>=0),
  unrealised_pnl REAL NOT NULL DEFAULT 0,
  realised_day_pnl REAL NOT NULL DEFAULT 0,
  broker_timestamp TEXT NOT NULL,
  received_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('broker_api','mt4_bridge','mt5_bridge','paper_simulator'))
);
CREATE INDEX IF NOT EXISTS idx_trading_account_snapshots_latest
  ON trading_account_snapshots(broker_connection_id, broker_timestamp DESC);

CREATE TABLE IF NOT EXISTS trading_positions (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_position_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  side TEXT NOT NULL CHECK(side IN ('long','short')),
  quantity REAL NOT NULL CHECK(quantity>0),
  average_entry_price REAL NOT NULL CHECK(average_entry_price>0),
  mark_price REAL NOT NULL CHECK(mark_price>=0),
  unrealised_pnl REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL CHECK(length(currency)=3),
  broker_updated_at TEXT NOT NULL,
  reconciled_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','closed','discrepancy')),
  UNIQUE(broker_connection_id, external_position_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_positions_open
  ON trading_positions(broker_connection_id,status);

CREATE TABLE IF NOT EXISTS trading_execution_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES trading_orders(id) ON DELETE RESTRICT,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  external_order_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('prepared','submitted','acknowledged','partially_filled','filled','rejected','unknown')),
  last_error_code TEXT,
  submitted_at TEXT,
  reconciled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trading_execution_attempts_order
  ON trading_execution_attempts(order_id,status);

CREATE TABLE IF NOT EXISTS trading_fills (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES trading_orders(id) ON DELETE RESTRICT,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  external_fill_id TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity>0),
  price REAL NOT NULL CHECK(price>0),
  fee REAL NOT NULL DEFAULT 0 CHECK(fee>=0),
  currency TEXT NOT NULL CHECK(length(currency)=3),
  filled_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  UNIQUE(broker_connection_id, external_fill_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_fills_order ON trading_fills(order_id,filled_at);

CREATE TABLE IF NOT EXISTS trading_risk_halts (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  reason_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  triggered_by TEXT NOT NULL,
  triggered_at TEXT NOT NULL,
  cleared_by TEXT,
  cleared_at TEXT,
  clear_reason TEXT,
  CHECK((cleared_at IS NULL AND cleared_by IS NULL) OR
        (cleared_at IS NOT NULL AND cleared_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_trading_risk_halts_active
  ON trading_risk_halts(broker_connection_id,cleared_at);
