UPDATE trading_broker_catalog
SET integration_status='available',
    notes='Read-only signed Trader API account, snapshot, instrument and daily deal-history adapter implemented. Async operation status is exposed; order transmission remains disabled until event correlation and margin/position certification pass.',
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE provider_id='exness';
