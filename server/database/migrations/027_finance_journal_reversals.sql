-- Explicit reversal links preserve immutable original journals while recording correcting entries.
CREATE TABLE IF NOT EXISTS finance_journal_reversals (
  id TEXT PRIMARY KEY,
  original_journal_entry_id TEXT NOT NULL UNIQUE REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  reversal_journal_entry_id TEXT NOT NULL UNIQUE REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK(original_journal_entry_id<>reversal_journal_entry_id)
);

CREATE INDEX IF NOT EXISTS idx_finance_journal_reversals_created
  ON finance_journal_reversals(created_at DESC);

CREATE TRIGGER IF NOT EXISTS prevent_finance_journal_reversal_update
BEFORE UPDATE ON finance_journal_reversals
BEGIN SELECT RAISE(ABORT,'Finance journal reversal links are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_finance_journal_reversal_delete
BEFORE DELETE ON finance_journal_reversals
BEGIN SELECT RAISE(ABORT,'Finance journal reversal links cannot be deleted.'); END;
