-- Durable double-entry general ledger. Posted journal entries and lines are immutable.
CREATE TABLE IF NOT EXISTS finance_accounts (
  code TEXT PRIMARY KEY CHECK(length(code) BETWEEN 1 AND 40),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','income','expense')),
  currency TEXT NOT NULL CHECK(length(currency)=3),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO finance_accounts(code,name,account_type,currency,created_at) VALUES
 ('1000-CASH-NGN','Cash and bank — NGN','asset','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('1100-RECEIVABLES-NGN','Accounts receivable — NGN','asset','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('2000-PAYABLES-NGN','Accounts payable — NGN','liability','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('3000-CAPITAL-NGN','Owner capital — NGN','equity','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('4000-REVENUE-NGN','Operating revenue — NGN','income','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('5000-EXPENSE-NGN','Operating expenses — NGN','expense','NGN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('1000-CASH-USD','Cash and bank — USD','asset','USD',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('4000-REVENUE-USD','Operating revenue — USD','income','USD',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('5000-EXPENSE-USD','Operating expenses — USD','expense','USD',strftime('%Y-%m-%dT%H:%M:%fZ','now'));

CREATE TABLE IF NOT EXISTS finance_journal_entries (
  id TEXT PRIMARY KEY,
  entry_number INTEGER NOT NULL UNIQUE,
  description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 500),
  currency TEXT NOT NULL CHECK(length(currency)=3),
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK(source_type IN ('manual','workspace','system','import')),
  source_reference TEXT,
  idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key) BETWEEN 8 AND 120),
  status TEXT NOT NULL DEFAULT 'posted' CHECK(status='posted'),
  total_minor_units INTEGER NOT NULL CHECK(total_minor_units>0),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  posted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_journal_lines (
  id TEXT PRIMARY KEY,
  journal_entry_id TEXT NOT NULL REFERENCES finance_journal_entries(id) ON DELETE RESTRICT,
  line_number INTEGER NOT NULL CHECK(line_number BETWEEN 1 AND 100),
  account_code TEXT NOT NULL REFERENCES finance_accounts(code) ON DELETE RESTRICT,
  side TEXT NOT NULL CHECK(side IN ('debit','credit')),
  amount_minor_units INTEGER NOT NULL CHECK(amount_minor_units>0),
  memo TEXT NOT NULL DEFAULT '' CHECK(length(memo)<=500),
  UNIQUE(journal_entry_id,line_number)
);

CREATE INDEX IF NOT EXISTS idx_finance_journal_entries_date ON finance_journal_entries(posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_journal_lines_account ON finance_journal_lines(account_code,journal_entry_id);

CREATE TRIGGER IF NOT EXISTS prevent_posted_journal_entry_update
BEFORE UPDATE ON finance_journal_entries BEGIN SELECT RAISE(ABORT,'Posted journal entries are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_posted_journal_entry_delete
BEFORE DELETE ON finance_journal_entries BEGIN SELECT RAISE(ABORT,'Posted journal entries cannot be deleted.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_posted_journal_line_update
BEFORE UPDATE ON finance_journal_lines BEGIN SELECT RAISE(ABORT,'Posted journal lines are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_posted_journal_line_delete
BEFORE DELETE ON finance_journal_lines BEGIN SELECT RAISE(ABORT,'Posted journal lines cannot be deleted.'); END;
