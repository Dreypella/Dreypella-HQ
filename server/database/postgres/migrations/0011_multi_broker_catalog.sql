-- PostgreSQL migration 0011: provider-neutral broker catalog and connection eligibility.
ALTER TABLE trading_broker_connections
  DROP CONSTRAINT IF EXISTS trading_broker_connections_provider_check,
  DROP CONSTRAINT IF EXISTS trading_broker_connections_account_type_check,
  DROP CONSTRAINT IF EXISTS trading_broker_connections_status_check;

ALTER TABLE trading_broker_connections
  ADD CONSTRAINT trading_broker_connections_provider_check
    CHECK(provider IN ('alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom')),
  ADD CONSTRAINT trading_broker_connections_account_type_check
    CHECK(account_type IN ('standard','cent','cash','margin','paper','pro','raw','zero','standard_cent','demo','leverage_plus','raw_spread','broker_defined')),
  ADD CONSTRAINT trading_broker_connections_status_check
    CHECK(status IN ('pending_verification','verified','disabled','error','manual_only','bridge_required'));

CREATE TABLE IF NOT EXISTS trading_broker_catalog (
  provider_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  connection_method TEXT NOT NULL CHECK(connection_method IN ('native_api','mt5_bridge','mt4_bridge','manual_only','custom_adapter')),
  supported_markets_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(supported_markets_json)='array'),
  account_types_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(account_types_json)='array'),
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(capabilities_json)='array'),
  integration_status TEXT NOT NULL CHECK(integration_status IN ('available','bridge_required','manual_only','planned')),
  official_url TEXT,
  automation_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL
);

INSERT INTO trading_broker_catalog
(provider_id,display_name,connection_method,supported_markets_json,account_types_json,capabilities_json,integration_status,official_url,automation_allowed,notes,updated_at)
VALUES
('alpaca','Alpaca','native_api','["stocks","crypto"]'::jsonb,'["cash","margin","paper"]'::jsonb,'["account_verification","orders","positions","daily_pnl_reconciliation"]'::jsonb,'available','https://alpaca.markets',TRUE,'Existing native API adapter. Daily P&L and transaction evidence must reconcile before execution.',now()),
('oanda','OANDA','native_api','["forex","metals"]'::jsonb,'["standard","practice"]'::jsonb,'["account_verification","orders","positions","daily_pnl_reconciliation"]'::jsonb,'available','https://www.oanda.com',TRUE,'Existing v20 API adapter. Transaction history, financing and commission evidence must reconcile before execution.',now()),
('exness','Exness','native_api','["forex","metals"]'::jsonb,'["standard","standard_cent","pro","raw","zero","demo"]'::jsonb,'["account_verification","account_equity","market_data","orders","positions","order_updates","transaction_history"]'::jsonb,'planned','https://www.exness.com',TRUE,'Native Trader API requires eligible verified account, API key and Ed25519 signing key. Standard MT4/MT5 accounts are not automatically eligible. Stocks are restricted; instrument conditions must be checked per account.',now()),
('headway','Headway','mt5_bridge','["forex","metals","stocks","crypto"]'::jsonb,'["broker_defined","demo"]'::jsonb,'["mt5_terminal_bridge","account_sync","trade_sync"]'::jsonb,'bridge_required','https://hw.online/mt5/',TRUE,'Headway supports MT4 and MT5; this HQ connector currently supports MT5 only. Use the exact demo/live server shown in the terminal and verify the demo account before use.',now()),
('assex_markets','Assex Markets','mt5_bridge','["forex","metals","crypto"]'::jsonb,'["standard","leverage_plus","raw_spread","demo"]'::jsonb,'["mt5_terminal_bridge","account_sync","trade_sync"]'::jsonb,'bridge_required','https://www.assexmarkets.com',FALSE,'AssexMarkets publicly advertises MT5 and states its MT5 service is provided through its Saint Lucia entity; its site also self-reports a Mwali license. These claims have not been independently verified. Read-only bridge only; automated execution remains disabled pending regulator/entity verification, jurisdictional eligibility review and written confirmation of permitted automation.',now()),
('mt4_bridge','MetaTrader 4 bridge','mt4_bridge','["forex","metals","stocks","crypto"]'::jsonb,'["broker_defined"]'::jsonb,'["account_sync","trade_sync"]'::jsonb,'planned',NULL,TRUE,'Generic MT4 bridge for brokers whose agreements permit automation.',now()),
('mt5_bridge','MetaTrader 5 bridge','mt5_bridge','["forex","metals","stocks","crypto"]'::jsonb,'["broker_defined"]'::jsonb,'["account_sync","position_sync","deal_history","instrument_metadata"]'::jsonb,'bridge_required',NULL,FALSE,'Generic authenticated read-only MT5 terminal bridge is implemented. Broker-specific execution remains blocked pending provider due diligence and demo certification.',now()),
('custom','Other broker / custom connector','custom_adapter','[]'::jsonb,'["broker_defined"]'::jsonb,'["custom_adapter"]'::jsonb,'planned',NULL,FALSE,'Requires provider due diligence, approved integration method and adapter certification.',now())
ON CONFLICT(provider_id) DO UPDATE SET
  display_name=EXCLUDED.display_name,
  connection_method=EXCLUDED.connection_method,
  supported_markets_json=EXCLUDED.supported_markets_json,
  account_types_json=EXCLUDED.account_types_json,
  capabilities_json=EXCLUDED.capabilities_json,
  integration_status=EXCLUDED.integration_status,
  official_url=EXCLUDED.official_url,
  automation_allowed=EXCLUDED.automation_allowed,
  notes=EXCLUDED.notes,
  updated_at=EXCLUDED.updated_at;
