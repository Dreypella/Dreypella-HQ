-- Imported bank statement transactions and one-to-one matching to posted cash ledger entries.
CREATE TABLE IF NOT EXISTS finance_bank_statement_lines (
  id TEXT PRIMARY KEY,
  account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  external_reference TEXT NOT NULL CHECK(length(external_reference) BETWEEN 1 AND 160),
  transaction_date TEXT NOT NULL CHECK(length(transaction_date)=10),
  description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 500),
  currency TEXT NOT NULL CHECK(length(currency)=3),
  amount_minor_units INTEGER NOT NULL CHECK(amount_minor_units<>0),
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK(status IN ('unmatched','reconciled')),
  matched_journal_entry_id TEXT REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  imported_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  imported_at TEXT NOT NULL,
  reconciled_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reconciled_at TEXT,
  UNIQUE(account_code,external_reference),
  CHECK((status='unmatched' AND matched_journal_entry_id IS NULL AND reconciled_by IS NULL AND reconciled_at IS NULL)
     OR (status='reconciled' AND matched_journal_entry_id IS NOT NULL AND reconciled_by IS NOT NULL AND reconciled_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_statement_match_unique
  ON finance_bank_statement_lines(account_code,matched_journal_entry_id)
  WHERE matched_journal_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_finance_statement_status_date
  ON finance_bank_statement_lines(account_code,status,transaction_date DESC);

CREATE TRIGGER IF NOT EXISTS prevent_reconciled_statement_line_update
BEFORE UPDATE ON finance_bank_statement_lines
WHEN OLD.status='reconciled'
BEGIN SELECT RAISE(ABORT,'Reconciled bank statement lines are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_reconciled_statement_line_delete
BEFORE DELETE ON finance_bank_statement_lines
WHEN OLD.status='reconciled'
BEGIN SELECT RAISE(ABORT,'Reconciled bank statement lines cannot be deleted.'); END;
