CREATE TABLE IF NOT EXISTS trading_position_baseline_sets (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  source_snapshot_id TEXT NOT NULL REFERENCES trading_account_snapshots(id) ON DELETE RESTRICT,
  approved_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TEXT NOT NULL,
  approval_reason TEXT NOT NULL CHECK(length(trim(approval_reason)) BETWEEN 1 AND 1000),
  UNIQUE(source_snapshot_id)
);
CREATE INDEX IF NOT EXISTS idx_trading_position_baselines_latest ON trading_position_baseline_sets(broker_connection_id,approved_at DESC);
CREATE TABLE IF NOT EXISTS trading_position_baseline_positions (
  id TEXT PRIMARY KEY,
  baseline_set_id TEXT NOT NULL REFERENCES trading_position_baseline_sets(id) ON DELETE RESTRICT,
  symbol TEXT NOT NULL,
  market TEXT NOT NULL CHECK(market IN ('stocks','metals','forex','crypto')),
  side TEXT NOT NULL CHECK(side IN ('long','short')),
  quantity REAL NOT NULL CHECK(quantity>0),
  average_entry_price REAL NOT NULL CHECK(average_entry_price>0),
  UNIQUE(baseline_set_id,symbol,side)
);
CREATE TRIGGER IF NOT EXISTS trading_position_baseline_sets_no_update
BEFORE UPDATE ON trading_position_baseline_sets
BEGIN SELECT RAISE(ABORT,'Approved trading position baselines are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS trading_position_baseline_sets_no_delete
BEFORE DELETE ON trading_position_baseline_sets
BEGIN SELECT RAISE(ABORT,'Approved trading position baselines are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS trading_position_baseline_positions_no_update
BEFORE UPDATE ON trading_position_baseline_positions
BEGIN SELECT RAISE(ABORT,'Approved trading position baseline positions are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS trading_position_baseline_positions_no_delete
BEFORE DELETE ON trading_position_baseline_positions
BEGIN SELECT RAISE(ABORT,'Approved trading position baseline positions are immutable.'); END;

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','trading.reconcile',strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS(SELECT 1 FROM roles WHERE id='founder_authority')
  AND EXISTS(SELECT 1 FROM permissions WHERE id='trading.reconcile');
