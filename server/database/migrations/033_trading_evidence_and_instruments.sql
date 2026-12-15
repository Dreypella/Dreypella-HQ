-- Additional evidence required by the broker risk gate and instrument-specific order validation.
ALTER TABLE trading_account_snapshots ADD COLUMN fees_day REAL NOT NULL DEFAULT 0;
ALTER TABLE trading_account_snapshots ADD COLUMN swaps_day REAL NOT NULL DEFAULT 0;
ALTER TABLE trading_account_snapshots ADD COLUMN daily_pnl_complete INTEGER NOT NULL DEFAULT 0 CHECK(daily_pnl_complete IN (0,1));
ALTER TABLE trading_account_snapshots ADD COLUMN reconciliation_status TEXT NOT NULL DEFAULT 'unverified' CHECK(reconciliation_status IN ('unverified','pending','matched','mismatch'));
ALTER TABLE trading_account_snapshots ADD COLUMN pnl_source TEXT NOT NULL DEFAULT 'unknown';

CREATE TABLE IF NOT EXISTS trading_instruments (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  symbol TEXT NOT NULL,
  min_quantity REAL NOT NULL CHECK(min_quantity>0),
  max_quantity REAL NOT NULL CHECK(max_quantity>=min_quantity),
  quantity_step REAL NOT NULL CHECK(quantity_step>0),
  price_tick REAL NOT NULL CHECK(price_tick>0),
  quantity_precision INTEGER NOT NULL CHECK(quantity_precision BETWEEN 0 AND 12),
  price_precision INTEGER NOT NULL CHECK(price_precision BETWEEN 0 AND 12),
  supported_order_types_json TEXT NOT NULL CHECK(json_valid(supported_order_types_json)),
  trading_status TEXT NOT NULL CHECK(trading_status IN ('open','closed','halted','unknown')),
  metadata_source TEXT NOT NULL CHECK(metadata_source IN ('broker_api','mt4_bridge','mt5_bridge','manual_review')),
  broker_updated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(broker_connection_id,symbol)
);
CREATE INDEX IF NOT EXISTS idx_trading_instruments_market ON trading_instruments(broker_connection_id,market,trading_status);

INSERT OR IGNORE INTO permissions(id,description) VALUES
('trading.reconcile','Refresh broker account evidence and reconcile broker order updates.');
INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo','trading.reconcile',strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS(SELECT 1 FROM roles WHERE id='ceo');
