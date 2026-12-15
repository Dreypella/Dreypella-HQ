UPDATE trading_broker_catalog
SET integration_status='bridge_required',
    automation_allowed=0,
    capabilities_json='["account_sync","position_sync","deal_history","instrument_metadata"]',
    notes='Generic authenticated read-only MT5 terminal bridge is implemented. Broker-specific execution remains blocked pending provider due diligence and demo certification.',
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE provider_id='mt5_bridge';
