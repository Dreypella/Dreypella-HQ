CREATE TABLE IF NOT EXISTS trading_position_baseline_sets (
  id TEXT PRIMARY KEY,
  broker_connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE RESTRICT,
  source_snapshot_id TEXT NOT NULL REFERENCES trading_account_snapshots(id) ON DELETE RESTRICT,
  approved_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ NOT NULL,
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
  quantity NUMERIC(24,8) NOT NULL CHECK(quantity>0),
  average_entry_price NUMERIC(24,12) NOT NULL CHECK(average_entry_price>0),
  UNIQUE(baseline_set_id,symbol,side)
);
CREATE OR REPLACE FUNCTION dreypella_reject_trading_position_baseline_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Approved trading position baselines are immutable.'; END $$;
DROP TRIGGER IF EXISTS trading_position_baseline_sets_no_update ON trading_position_baseline_sets;
CREATE TRIGGER trading_position_baseline_sets_no_update BEFORE UPDATE OR DELETE ON trading_position_baseline_sets
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_position_baseline_mutation();
DROP TRIGGER IF EXISTS trading_position_baseline_positions_no_update ON trading_position_baseline_positions;
CREATE TRIGGER trading_position_baseline_positions_no_update BEFORE UPDATE OR DELETE ON trading_position_baseline_positions
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_trading_position_baseline_mutation();

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','trading.reconcile',now()
WHERE EXISTS(SELECT 1 FROM roles WHERE id='founder_authority')
  AND EXISTS(SELECT 1 FROM permissions WHERE id='trading.reconcile')
ON CONFLICT(role_id,permission_id) DO NOTHING;
