-- PostgreSQL migration 0024: fail closed on un-certified multi-broker execution.
-- Read-only account/position/order synchronisation remains separate from order transmission.

UPDATE trading_broker_catalog
SET automation_allowed=FALSE,
    notes=CASE provider_id
      WHEN 'exness' THEN 'Read-only account, instrument, event and transaction-history integration only. Paper order transmission remains disabled until native operation status, fills, daily P&L and independent position reconciliation are certified.'
      WHEN 'headway' THEN 'Read-only MT5 bridge only. Paper order transmission remains disabled until terminal order placement, deal history, partial fills, reconnect recovery and daily P&L reconciliation are certified for the exact broker server.'
      WHEN 'assex_markets' THEN 'Read-only MT5 bridge only. Automated execution remains disabled pending independent entity/regulatory due diligence, jurisdictional eligibility, written automation confirmation and full demo certification.'
      WHEN 'mt4_bridge' THEN 'Planned read-only provider integration. Automated execution remains disabled until a broker-specific bridge and demo certification are complete.'
      WHEN 'mt5_bridge' THEN 'Read-only MT5 bridge. Automated execution remains disabled until broker-specific demo certification, deal history and recovery tests are complete.'
      WHEN 'custom' THEN 'No execution permitted until provider due diligence, integration review and broker-specific certification are complete.'
      ELSE notes
    END,
    updated_at=now()
WHERE provider_id IN ('exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom');
