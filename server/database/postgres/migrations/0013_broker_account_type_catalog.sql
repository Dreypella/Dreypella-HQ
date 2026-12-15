ALTER TABLE trading_broker_connections
  DROP CONSTRAINT IF EXISTS trading_broker_connections_account_type_check;

ALTER TABLE trading_broker_connections
  ADD CONSTRAINT trading_broker_connections_account_type_check
  CHECK(account_type IN (
    'standard','cent','cash','margin','paper','practice','pro','raw','zero',
    'standard_cent','demo','leverage_plus','raw_spread','broker_defined'
  ));
