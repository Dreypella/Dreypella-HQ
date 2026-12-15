-- PostgreSQL migration 0008: complete broker evidence fields and instrument constraints.
ALTER TABLE trading_account_snapshots ADD COLUMN IF NOT EXISTS fees_day NUMERIC(24,8) NOT NULL DEFAULT 0;
ALTER TABLE trading_account_snapshots ADD COLUMN IF NOT EXISTS swaps_day NUMERIC(24,8) NOT NULL DEFAULT 0;
ALTER TABLE trading_account_snapshots ADD COLUMN IF NOT EXISTS daily_pnl_complete BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE trading_account_snapshots ADD COLUMN IF NOT EXISTS reconciliation_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK(reconciliation_status IN ('unverified','pending','matched','mismatch'));
ALTER TABLE trading_account_snapshots ADD COLUMN IF NOT EXISTS pnl_source TEXT NOT NULL DEFAULT 'unknown';
CREATE TABLE IF NOT EXISTS trading_instruments (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  symbol TEXT NOT NULL,
  min_quantity NUMERIC(24,8) NOT NULL CHECK(min_quantity>0),
  max_quantity NUMERIC(24,8) NOT NULL CHECK(max_quantity>=min_quantity),
  quantity_step NUMERIC(24,12) NOT NULL CHECK(quantity_step>0),
  price_tick NUMERIC(24,12) NOT NULL CHECK(price_tick>0),
  quantity_precision INTEGER NOT NULL CHECK(quantity_precision BETWEEN 0 AND 12),
  price_precision INTEGER NOT NULL CHECK(price_precision BETWEEN 0 AND 12),
  supported_order_types_json JSONB NOT NULL CHECK(jsonb_typeof(supported_order_types_json)='array'),
  trading_status TEXT NOT NULL CHECK(trading_status IN ('open','closed','halted','unknown')),
  metadata_source TEXT NOT NULL CHECK(metadata_source IN ('broker_api','mt4_bridge','mt5_bridge','manual_review')),
  broker_updated_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(broker_connection_id,symbol)
);
CREATE INDEX IF NOT EXISTS idx_trading_instruments_market ON trading_instruments(broker_connection_id,market,trading_status);
INSERT INTO permissions(id,description) VALUES
('trading.reconcile','Refresh broker account evidence and reconcile broker order updates.')
ON CONFLICT(id) DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo','trading.reconcile',now() WHERE EXISTS(SELECT 1 FROM roles WHERE id='ceo')
ON CONFLICT DO NOTHING;
