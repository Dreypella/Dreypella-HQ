ALTER TABLE trading_account_snapshots ADD COLUMN margin_reconciliation_status TEXT NOT NULL DEFAULT 'pending'
  CHECK(margin_reconciliation_status IN ('pending','matched','mismatch'));
