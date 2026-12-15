-- Expand broker connectivity without assuming every broker offers a direct API.
-- Defer FK checks while replacing the parent table in this single migration transaction.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE trading_broker_connections_new (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL CHECK(provider IN ('alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom')),
 environment TEXT NOT NULL CHECK(environment IN ('paper','live')),
 display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120),
 external_account_id TEXT NOT NULL,
 account_currency TEXT NOT NULL CHECK(length(account_currency)=3),
 account_type TEXT NOT NULL DEFAULT 'standard' CHECK(account_type IN ('standard','cent','cash','margin','paper','practice','pro','raw','zero','standard_cent','demo','leverage_plus','raw_spread','broker_defined')),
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

-- The preceding 019_broker_directory migration created a legacy catalog schema.
-- Rebuild it into this canonical schema and retain its existing provider records.
ALTER TABLE trading_broker_catalog RENAME TO trading_broker_catalog_legacy;

CREATE TABLE trading_broker_catalog (
 provider_id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 connection_method TEXT NOT NULL CHECK(connection_method IN ('native_api','mt5_bridge','mt4_bridge','manual_only','custom_adapter')),
 supported_markets_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(supported_markets_json)),
 account_types_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(account_types_json)),
 capabilities_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(capabilities_json)),
 integration_status TEXT NOT NULL CHECK(integration_status IN ('available','bridge_required','manual_only','planned')),
 official_url TEXT,
 automation_allowed INTEGER NOT NULL DEFAULT 0 CHECK(automation_allowed IN (0,1)),
 notes TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL
);

INSERT INTO trading_broker_catalog
(provider_id,display_name,connection_method,supported_markets_json,account_types_json,capabilities_json,integration_status,official_url,automation_allowed,notes,updated_at)
SELECT provider_id,display_name,
 CASE connection_method WHEN 'manual' THEN 'manual_only' WHEN 'custom' THEN 'custom_adapter' ELSE connection_method END,
 markets_json,'[]','[]',
 CASE integration_status WHEN 'active' THEN 'available' WHEN 'manual_only' THEN 'manual_only' ELSE 'planned' END,
 COALESCE(documentation_url,''),automated_trading_allowed,capability_notes,updated_at
FROM trading_broker_catalog_legacy;

DROP TABLE trading_broker_catalog_legacy;

INSERT OR REPLACE INTO trading_broker_catalog
(provider_id,display_name,connection_method,supported_markets_json,account_types_json,capabilities_json,integration_status,official_url,automation_allowed,notes,updated_at)
VALUES
('alpaca','Alpaca','native_api','["stocks","crypto"]','["cash","margin","paper"]','["account_verification","orders","positions"]','available','https://alpaca.markets',1,'Existing native API adapter; verify account and asset eligibility.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('oanda','OANDA','native_api','["forex","metals"]','["standard","practice"]','["account_verification","orders","positions"]','available','https://www.oanda.com',1,'Existing native API adapter; verify account region and instrument availability.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('exness','Exness','native_api','["forex","metals","crypto"]','["standard","standard_cent","pro","raw","zero","demo"]','["account_verification","account_equity","market_data","orders","positions","order_updates"]','planned','https://www.exness.com',1,'Exness API is documented by the broker, but requires an eligible fully verified Exness account and API authorisation. Standard MT4/MT5 accounts do not connect to this API. Current API instrument endpoints exclude stocks and indices.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('headway','Headway','mt5_bridge','["forex","metals","indices","stocks","crypto"]','["standard","cent","pro","raw","demo"]','["mt4_terminal_bridge","mt5_terminal_bridge","account_sync","trade_sync"]','bridge_required','https://hw.site',1,'Headway documents MT4/MT5 order execution and Expert Advisor support. A secured terminal bridge is still required.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('assex_markets','Assex Markets','mt5_bridge','["forex","metals","indices","crypto"]','["standard","demo"]','["mt5_terminal_bridge","account_sync","trade_sync"]','bridge_required','https://www.assexmarkets.com',0,'Broker website advertises MT5 and algorithmic trading. Integration remains blocked pending independent regulatory due diligence, jurisdictional eligibility review, and confirmation of permitted automated execution. Treat as high-risk pending verification.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('mt4_bridge','MetaTrader 4 bridge','mt4_bridge','["forex","metals","indices","stocks","crypto"]','["broker_defined"]','["account_sync","trade_sync"]','planned',NULL,1,'Generic MT4 bridge for brokers whose agreements permit automation.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('mt5_bridge','MetaTrader 5 bridge','mt5_bridge','["forex","metals","indices","stocks","crypto"]','["broker_defined"]','["account_sync","trade_sync"]','planned',NULL,1,'Generic MT5 bridge for brokers whose agreements permit automation.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('custom','Other broker / custom connector','custom_adapter','[]','["broker_defined"]','["custom_adapter"]','planned',NULL,0,'Requires provider due diligence, approved integration method and adapter tests.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
