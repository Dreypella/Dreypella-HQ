-- PostgreSQL migration 0023: DPN WireGuard gateway operations and lawful uplink inventory.
-- The gateway agent stores public keys only; WireGuard private keys remain on the gateway/client devices.

ALTER TABLE dpn_gateways ADD COLUMN IF NOT EXISTS wireguard_interface TEXT;
ALTER TABLE dpn_gateways ADD COLUMN IF NOT EXISTS wireguard_listen_port INTEGER;
ALTER TABLE dpn_gateways ADD COLUMN IF NOT EXISTS server_public_key TEXT;
ALTER TABLE dpn_gateways ADD COLUMN IF NOT EXISTS tunnel_network_cidr CIDR;
ALTER TABLE dpn_devices ADD COLUMN IF NOT EXISTS tunnel_address INET;

DO $dpn_gateway_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='dpn_gateways_wireguard_interface_check') THEN
    ALTER TABLE dpn_gateways ADD CONSTRAINT dpn_gateways_wireguard_interface_check
      CHECK (wireguard_interface IS NULL OR wireguard_interface ~ '^[A-Za-z0-9_.-]{1,15}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='dpn_gateways_wireguard_port_check') THEN
    ALTER TABLE dpn_gateways ADD CONSTRAINT dpn_gateways_wireguard_port_check
      CHECK (wireguard_listen_port IS NULL OR wireguard_listen_port BETWEEN 1024 AND 65535);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='dpn_gateways_server_public_key_check') THEN
    ALTER TABLE dpn_gateways ADD CONSTRAINT dpn_gateways_server_public_key_check
      CHECK (server_public_key IS NULL OR server_public_key ~ '^[A-Za-z0-9+/]{43}=$');
  END IF;
END;
$dpn_gateway_constraints$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_dpn_approved_device_tunnel_address
  ON dpn_devices(gateway_id,tunnel_address)
  WHERE status='approved' AND tunnel_address IS NOT NULL;

CREATE TABLE IF NOT EXISTS dpn_gateway_uplinks (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES dpn_gateways(id) ON DELETE RESTRICT,
  uplink_code TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 120),
  source_type TEXT NOT NULL CHECK(source_type IN (
    'free_public_wifi','community_network','institution_wifi','employee_authorized',
    'company_funded_mobile','carrier_sponsored','other_authorized'
  )),
  interface_name TEXT NOT NULL CHECK(interface_name ~ '^[A-Za-z0-9_.:-]{1,32}$'),
  cost_class TEXT NOT NULL DEFAULT 'unknown' CHECK(cost_class IN ('free','employee_paid','company_paid','sponsored','unknown')),
  access_status TEXT NOT NULL DEFAULT 'unknown' CHECK(access_status IN ('unknown','authorized','needs_captive_portal','blocked','offline')),
  health_status TEXT NOT NULL DEFAULT 'unknown' CHECK(health_status IN ('unknown','healthy','degraded','offline')),
  terms_accepted_at TIMESTAMPTZ,
  owner_permission_verified_at TIMESTAMPTZ,
  priority INTEGER NOT NULL DEFAULT 100 CHECK(priority BETWEEN 1 AND 10000),
  metered BOOLEAN NOT NULL DEFAULT TRUE,
  last_health_check_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(gateway_id,uplink_code),
  CHECK(access_status<>'authorized' OR terms_accepted_at IS NOT NULL),
  CHECK(source_type NOT IN ('institution_wifi','employee_authorized') OR access_status<>'authorized' OR owner_permission_verified_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_dpn_gateway_uplinks_health
  ON dpn_gateway_uplinks(gateway_id,access_status,health_status,priority);

CREATE TABLE IF NOT EXISTS dpn_gateway_events (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES dpn_gateways(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failure','blocked','info')),
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dpn_gateway_events_gateway_time
  ON dpn_gateway_events(gateway_id,occurred_at DESC);

CREATE OR REPLACE FUNCTION dreypella_reject_dpn_gateway_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DPN gateway events are immutable.' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS prevent_dpn_gateway_event_update ON dpn_gateway_events;
CREATE TRIGGER prevent_dpn_gateway_event_update BEFORE UPDATE ON dpn_gateway_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_dpn_gateway_event_mutation();
DROP TRIGGER IF EXISTS prevent_dpn_gateway_event_delete ON dpn_gateway_events;
CREATE TRIGGER prevent_dpn_gateway_event_delete BEFORE DELETE ON dpn_gateway_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_dpn_gateway_event_mutation();
