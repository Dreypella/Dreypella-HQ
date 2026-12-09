-- Monthly finance period locks. Close records are immutable and retain the human reason and actor.
CREATE TABLE IF NOT EXISTS finance_period_closes (
  period_key TEXT PRIMARY KEY CHECK(length(period_key)=7 AND substr(period_key,5,1)='-'),
  period_start TEXT NOT NULL CHECK(length(period_start)=10),
  period_end TEXT NOT NULL CHECK(length(period_end)=10),
  close_reason TEXT NOT NULL CHECK(length(close_reason) BETWEEN 1 AND 1000),
  closed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  closed_at TEXT NOT NULL,
  CHECK(period_start=period_key||'-01')
);

CREATE INDEX IF NOT EXISTS idx_finance_period_closes_date
  ON finance_period_closes(period_end DESC);

CREATE TRIGGER IF NOT EXISTS prevent_finance_period_close_update
BEFORE UPDATE ON finance_period_closes
BEGIN SELECT RAISE(ABORT,'Finance period close records are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_finance_period_close_delete
BEFORE DELETE ON finance_period_closes
BEGIN SELECT RAISE(ABORT,'Finance period close records cannot be deleted.'); END;
