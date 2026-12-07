-- Broker directory and integration capability registry.
-- Directory availability is separate from verified account connectivity.
CREATE TABLE IF NOT EXISTS trading_broker_catalog (
 provider_id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 connection_method TEXT NOT NULL CHECK(connection_method IN ('native_api','mt4_bridge','mt5_bridge','manual','custom')),
 markets_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(markets_json)),
 platforms_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(platforms_json)),
 integration_status TEXT NOT NULL CHECK(integration_status IN ('active','adapter_required','manual_only','review_required')),
 automated_trading_allowed INTEGER NOT NULL DEFAULT 0 CHECK(automated_trading_allowed IN (0,1)),
 documentation_url TEXT,
 terms_url TEXT,
 capability_notes TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO trading_broker_catalog
(provider_id,display_name,connection_method,markets_json,platforms_json,integration_status,automated_trading_allowed,documentation_url,terms_url,capability_notes,updated_at)
VALUES
('alpaca','Alpaca','native_api','["stocks","crypto"]','["REST API"]','active',1,'https://docs.alpaca.markets/','', 'Existing native adapter. Asset and account eligibility must be checked.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('oanda','OANDA','native_api','["forex","metals"]','["REST API"]','active',1,'https://developer.oanda.com/','', 'Existing native adapter. Account region and instrument availability must be checked.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('exness','Exness','native_api','["forex","metals","crypto"]','["Exness Trading API","REST","WebSocket"]','adapter_required',1,'https://www.exness.com/','https://get.exness.help/hc/en-us/articles/27866287512476-Exness-API','Official Trading API supports account data and trading for eligible, verified Exness API accounts. API keys require signing and account access-point discovery; current API excludes stocks and indices.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('headway','Headway','mt5_bridge','["forex","metals","crypto","stocks"]','["MetaTrader 4","MetaTrader 5"]','adapter_required',1,'https://hw.online/mt5/','https://hw-broker.com/documents/client-agreement/','Official agreement directs orders through MT4/MT5. A separately secured terminal bridge and broker/account verification are required before automated submission.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('assexmarkets','Assex Markets','manual','["forex","metals","crypto"]','["MetaTrader 5"]','manual_only',0,'https://www.assexmarkets.com/metatrader5','https://www.assexmarkets.com/terms-and-conditions','Manual MT5 access only in this release. Published terms restrict automated bots and Expert Advisors that submit orders without direct manual intervention; no automated connector will be enabled without written broker authorisation.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('custom_mt4','Other MT4 brokers','custom','["stocks","metals","forex","crypto"]','["MetaTrader 4"]','review_required',0,'','','Custom broker support requires server, account-type, jurisdiction, API/bridge permission and execution-policy verification.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('custom_mt5','Other MT5 brokers','custom','["stocks","metals","forex","crypto"]','["MetaTrader 5"]','review_required',0,'','','Custom broker support requires server, account-type, jurisdiction, API/bridge permission and execution-policy verification.',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('other','Other broker / exchange','custom','["stocks","metals","forex","crypto"]','[]','review_required',0,'','','Add a provider only after its official API, terms, jurisdiction and account permissions are reviewed.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
CREATE INDEX IF NOT EXISTS idx_trading_broker_catalog_status ON trading_broker_catalog(integration_status,display_name);
