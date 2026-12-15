CREATE TABLE IF NOT EXISTS trading_broker_events (
 id TEXT PRIMARY KEY,
 connection_id TEXT NOT NULL REFERENCES trading_broker_connections(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,
 event_type TEXT NOT NULL,
 event_key TEXT NOT NULL,
 operation_id TEXT,
 client_request_id TEXT,
 status TEXT,
 event_time TIMESTAMPTZ,
 payload_json JSONB NOT NULL,
 received_at TIMESTAMPTZ NOT NULL,
 UNIQUE(connection_id,event_key)
);
CREATE INDEX IF NOT EXISTS idx_trading_broker_events_connection_time
 ON trading_broker_events(connection_id,event_time DESC);
CREATE INDEX IF NOT EXISTS idx_trading_broker_events_operation
 ON trading_broker_events(connection_id,operation_id);
CREATE INDEX IF NOT EXISTS idx_trading_broker_events_client_request
 ON trading_broker_events(connection_id,client_request_id);

CREATE TABLE IF NOT EXISTS trading_broker_event_streams (
 connection_id TEXT PRIMARY KEY REFERENCES trading_broker_connections(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('connecting','connected','reconnecting','stopped','error')),
 last_connected_at TIMESTAMPTZ,
 last_event_at TIMESTAMPTZ,
 last_snapshot_at TIMESTAMPTZ,
 last_error_code TEXT,
 updated_at TIMESTAMPTZ NOT NULL
);
