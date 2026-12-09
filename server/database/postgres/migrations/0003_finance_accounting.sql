-- PostgreSQL migration 0003: finance ledger, bank reconciliation, reversals and period close.
-- Mirrors SQLite migrations 023-028 using native PostgreSQL types and immutable controls.

CREATE TABLE IF NOT EXISTS finance_accounts (
  code TEXT PRIMARY KEY CHECK(char_length(code) BETWEEN 1 AND 40),
  name TEXT NOT NULL CHECK(char_length(name) BETWEEN 1 AND 120),
  account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','income','expense')),
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_cash_account BOOLEAN NOT NULL DEFAULT FALSE,
  cash_flow_category TEXT NOT NULL DEFAULT 'unclassified'
    CHECK(cash_flow_category IN ('operating','investing','financing','unclassified')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO finance_accounts(code,name,account_type,currency,is_active,is_cash_account,cash_flow_category)
VALUES
 ('1000-CASH-NGN','Cash and bank — NGN','asset','NGN',TRUE,TRUE,'unclassified'),
 ('1100-RECEIVABLES-NGN','Accounts receivable — NGN','asset','NGN',TRUE,FALSE,'unclassified'),
 ('2000-PAYABLES-NGN','Accounts payable — NGN','liability','NGN',TRUE,FALSE,'unclassified'),
 ('3000-CAPITAL-NGN','Owner capital — NGN','equity','NGN',TRUE,FALSE,'financing'),
 ('4000-REVENUE-NGN','Operating revenue — NGN','income','NGN',TRUE,FALSE,'operating'),
 ('5000-EXPENSE-NGN','Operating expenses — NGN','expense','NGN',TRUE,FALSE,'operating'),
 ('1000-CASH-USD','Cash and bank — USD','asset','USD',TRUE,TRUE,'unclassified'),
 ('4000-REVENUE-USD','Operating revenue — USD','income','USD',TRUE,FALSE,'operating'),
 ('5000-EXPENSE-USD','Operating expenses — USD','expense','USD',TRUE,FALSE,'operating')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE IF NOT EXISTS finance_journal_entries (
  id TEXT PRIMARY KEY,
  entry_number BIGINT NOT NULL UNIQUE,
  description TEXT NOT NULL CHECK(char_length(description) BETWEEN 1 AND 500),
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK(source_type IN ('manual','workspace','system','import')),
  source_reference TEXT,
  idempotency_key TEXT NOT NULL UNIQUE CHECK(char_length(idempotency_key) BETWEEN 8 AND 120),
  status TEXT NOT NULL DEFAULT 'posted' CHECK(status='posted'),
  total_minor_units BIGINT NOT NULL CHECK(total_minor_units>0),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_finance_journal_entries_date ON finance_journal_entries(posted_at DESC);

CREATE TABLE IF NOT EXISTS finance_journal_lines (
  id TEXT PRIMARY KEY,
  journal_entry_id TEXT NOT NULL REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  line_number INTEGER NOT NULL CHECK(line_number BETWEEN 1 AND 100),
  account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  side TEXT NOT NULL CHECK(side IN ('debit','credit')),
  amount_minor_units BIGINT NOT NULL CHECK(amount_minor_units>0),
  memo TEXT NOT NULL DEFAULT '' CHECK(char_length(memo)<=500),
  UNIQUE(journal_entry_id,line_number)
);
CREATE INDEX IF NOT EXISTS idx_finance_journal_lines_account ON finance_journal_lines(account_code,journal_entry_id);

CREATE TABLE IF NOT EXISTS finance_bank_statement_lines (
  id TEXT PRIMARY KEY,
  account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  external_reference TEXT NOT NULL CHECK(char_length(external_reference) BETWEEN 1 AND 160),
  transaction_date DATE NOT NULL,
  description TEXT NOT NULL CHECK(char_length(description) BETWEEN 1 AND 500),
  currency TEXT NOT NULL CHECK(char_length(currency)=3),
  amount_minor_units BIGINT NOT NULL CHECK(amount_minor_units<>0),
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK(status IN ('unmatched','reconciled')),
  matched_journal_entry_id TEXT REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  imported_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  imported_at TIMESTAMPTZ NOT NULL,
  reconciled_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reconciled_at TIMESTAMPTZ,
  UNIQUE(account_code,external_reference),
  CHECK((status='unmatched' AND matched_journal_entry_id IS NULL AND reconciled_by IS NULL AND reconciled_at IS NULL)
     OR (status='reconciled' AND matched_journal_entry_id IS NOT NULL AND reconciled_by IS NOT NULL AND reconciled_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_statement_match_unique
  ON finance_bank_statement_lines(account_code,matched_journal_entry_id)
  WHERE matched_journal_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_finance_statement_status_date
  ON finance_bank_statement_lines(account_code,status,transaction_date DESC);

CREATE TABLE IF NOT EXISTS finance_journal_reversals (
  id TEXT PRIMARY KEY,
  original_journal_entry_id TEXT NOT NULL UNIQUE REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  reversal_journal_entry_id TEXT NOT NULL UNIQUE REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK(original_journal_entry_id<>reversal_journal_entry_id)
);
CREATE INDEX IF NOT EXISTS idx_finance_journal_reversals_created ON finance_journal_reversals(created_at DESC);

CREATE TABLE IF NOT EXISTS finance_period_closes (
  period_key TEXT PRIMARY KEY CHECK(char_length(period_key)=7 AND substring(period_key,5,1)='-'),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  close_reason TEXT NOT NULL CHECK(char_length(close_reason) BETWEEN 1 AND 1000),
  closed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  closed_at TIMESTAMPTZ NOT NULL,
  CHECK(period_start=to_date(period_key||'-01','YYYY-MM-DD')),
  CHECK(period_end>=period_start)
);
CREATE INDEX IF NOT EXISTS idx_finance_period_closes_date ON finance_period_closes(period_end DESC);

CREATE OR REPLACE FUNCTION dreypella_reject_finance_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Posted finance records are immutable.' USING ERRCODE='55000'; END;
$$;

DROP TRIGGER IF EXISTS prevent_posted_journal_entry_update ON finance_journal_entries;
CREATE TRIGGER prevent_posted_journal_entry_update BEFORE UPDATE ON finance_journal_entries
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_posted_journal_entry_delete ON finance_journal_entries;
CREATE TRIGGER prevent_posted_journal_entry_delete BEFORE DELETE ON finance_journal_entries
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_posted_journal_line_update ON finance_journal_lines;
CREATE TRIGGER prevent_posted_journal_line_update BEFORE UPDATE ON finance_journal_lines
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_posted_journal_line_delete ON finance_journal_lines;
CREATE TRIGGER prevent_posted_journal_line_delete BEFORE DELETE ON finance_journal_lines
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_finance_journal_reversal_update ON finance_journal_reversals;
CREATE TRIGGER prevent_finance_journal_reversal_update BEFORE UPDATE ON finance_journal_reversals
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_finance_journal_reversal_delete ON finance_journal_reversals;
CREATE TRIGGER prevent_finance_journal_reversal_delete BEFORE DELETE ON finance_journal_reversals
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_finance_period_close_update ON finance_period_closes;
CREATE TRIGGER prevent_finance_period_close_update BEFORE UPDATE ON finance_period_closes
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();
DROP TRIGGER IF EXISTS prevent_finance_period_close_delete ON finance_period_closes;
CREATE TRIGGER prevent_finance_period_close_delete BEFORE DELETE ON finance_period_closes
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_finance_mutation();

CREATE OR REPLACE FUNCTION dreypella_reject_reconciled_statement_line_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status='reconciled' THEN RAISE EXCEPTION 'Reconciled bank statement lines cannot be deleted.' USING ERRCODE='55000'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status='reconciled' THEN RAISE EXCEPTION 'Reconciled bank statement lines are immutable.' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_reconciled_statement_line_update ON finance_bank_statement_lines;
CREATE TRIGGER prevent_reconciled_statement_line_update BEFORE UPDATE ON finance_bank_statement_lines
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_reconciled_statement_line_mutation();
DROP TRIGGER IF EXISTS prevent_reconciled_statement_line_delete ON finance_bank_statement_lines;
CREATE TRIGGER prevent_reconciled_statement_line_delete BEFORE DELETE ON finance_bank_statement_lines
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_reconciled_statement_line_mutation();
