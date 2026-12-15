-- Expand account-type constraints for Exness and MT4/MT5 broker variants.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE trading_broker_connections_new (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL CHECK(provider IN ('alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom')),
 environment TEXT NOT NULL CHECK(environment IN ('paper','live')),
 display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120),
 external_account_id TEXT NOT NULL,
 account_currency TEXT NOT NULL CHECK(length(account_currency)=3),
 account_type TEXT NOT NULL DEFAULT 'standard' CHECK(account_type IN (
  'standard','cent','cash','margin','paper','practice','pro','raw','zero','standard_cent',
  'demo','leverage_plus','raw_spread','broker_defined'
 )),
 credentials_ciphertext TEXT NOT NULL,
 credentials_iv TEXT NOT NULL,
 credentials_tag TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(status IN ('pending_verification','verified','disabled','error','manual_only','bridge_required')),
 last_verified_at TEXT,
 last_error_code TEXT,
 created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(provider,environment,external_account_id)
);

INSERT INTO trading_broker_connections_new
SELECT id,provider,environment,display_name,external_account_id,account_currency,account_type,
 credentials_ciphertext,credentials_iv,credentials_tag,status,last_verified_at,last_error_code,
 created_by,created_at,updated_at
FROM trading_broker_connections;

DROP TABLE trading_broker_connections;
ALTER TABLE trading_broker_connections_new RENAME TO trading_broker_connections;
CREATE INDEX IF NOT EXISTS idx_trading_connections_status ON trading_broker_connections(status,environment);
