-- Finance reporting metadata. Cash accounts are explicitly identified; offset account
-- classifications drive the direct cash movement report without guessing from account codes.
ALTER TABLE finance_accounts ADD COLUMN is_cash_account INTEGER NOT NULL DEFAULT 0
  CHECK(is_cash_account IN (0,1));
ALTER TABLE finance_accounts ADD COLUMN cash_flow_category TEXT NOT NULL DEFAULT 'unclassified'
  CHECK(cash_flow_category IN ('operating','investing','financing','unclassified'));

UPDATE finance_accounts SET is_cash_account=1 WHERE code IN ('1000-CASH-NGN','1000-CASH-USD');
UPDATE finance_accounts SET cash_flow_category='operating'
  WHERE account_type IN ('income','expense','receivable','payable');
UPDATE finance_accounts SET cash_flow_category='financing'
  WHERE account_type IN ('equity','liability');
