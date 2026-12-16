-- PostgreSQL migration 0016: Dreypella Private Network identity, access and carrier programme.
-- This stores public device identity and policy metadata only. Never store WireGuard private keys here.

CREATE TABLE IF NOT EXISTS dpn_gateways (
  id TEXT PRIMARY KEY,
  gateway_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 120),
  region_code TEXT NOT NULL,
  endpoint_host TEXT,
  public_key_fingerprint TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','provisioning','online','degraded','offline','retired')),
  last_heartbeat_at TIMESTAMPTZ,
  created_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dpn_gateways_status ON dpn_gateways(status,last_heartbeat_at);

CREATE TABLE IF NOT EXISTS dpn_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  gateway_id TEXT REFERENCES dpn_gateways(id) ON DELETE RESTRICT,
  device_name TEXT NOT NULL CHECK(char_length(btrim(device_name)) BETWEEN 1 AND 120),
  platform TEXT NOT NULL CHECK(platform IN ('android','ios','windows','macos','linux','other')),
  public_key TEXT NOT NULL,
  public_key_fingerprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','blocked','revoked')),
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  revoked_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(metadata_json)='object'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((status<>'approved') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK((status<>'revoked') OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_dpn_devices_user_status ON dpn_devices(user_id,status);
CREATE INDEX IF NOT EXISTS idx_dpn_devices_gateway_status ON dpn_devices(gateway_id,status);

CREATE TABLE IF NOT EXISTS dpn_access_policies (
  id TEXT PRIMARY KEY,
  policy_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','suspended','retired')),
  allowed_services_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_services_json)='array'),
  allowed_routes_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_routes_json)='array'),
  split_tunnel BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dpn_access_policies_status ON dpn_access_policies(status);

CREATE TABLE IF NOT EXISTS dpn_device_policy_grants (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES dpn_devices(id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL REFERENCES dpn_access_policies(id) ON DELETE RESTRICT,
  granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL,
  revoked_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at TIMESTAMPTZ,
  reason TEXT NOT NULL DEFAULT '',
  UNIQUE(device_id,policy_id,granted_at),
  CHECK((revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dpn_one_active_policy_grant
 ON dpn_device_policy_grants(device_id,policy_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dpn_grants_policy ON dpn_device_policy_grants(policy_id,revoked_at);

CREATE TABLE IF NOT EXISTS dpn_connection_events (
  id TEXT PRIMARY KEY,
  device_id TEXT REFERENCES dpn_devices(id) ON DELETE RESTRICT,
  gateway_id TEXT REFERENCES dpn_gateways(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','system','gateway')),
  actor_id TEXT,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failure','blocked','info')),
  source_region TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dpn_connection_events_device_time ON dpn_connection_events(device_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_dpn_connection_events_gateway_time ON dpn_connection_events(gateway_id,occurred_at DESC);

CREATE TABLE IF NOT EXISTS dpn_carrier_programs (
  id TEXT PRIMARY KEY,
  carrier_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 120),
  country_code CHAR(2) NOT NULL DEFAULT 'NG',
  status TEXT NOT NULL DEFAULT 'not_available' CHECK(status IN ('not_available','researching','negotiating','contracted','pilot','active','suspended','terminated')),
  agreement_reference TEXT,
  service_scope_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(service_scope_json)='array'),
  verified_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  updated_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(status NOT IN ('contracted','pilot','active') OR (agreement_reference IS NOT NULL AND verified_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_dpn_carrier_programs_status ON dpn_carrier_programs(status,country_code);

INSERT INTO permissions(id,description) VALUES
('dpn.read','Read Dreypella Private Network gateway, device, policy and carrier status.'),
('dpn.manage','Manage DPN gateways, device approvals, access policies and device revocation.'),
('dpn.carriers.manage','Manage carrier sponsorship due diligence and verified programme records.')
ON CONFLICT(id) DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $founder_guard$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read',
    'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
    'workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read',
    'workspace.reports.read','workspace.company-memory.read','workspace.investment.read',
    'workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read',
    'workspace.customer-relations.read'
  ) THEN
    RAISE EXCEPTION 'Founder Authority permissions are restricted to read-only oversight.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$founder_guard$;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions WHERE id IN ('dpn.read','dpn.manage','dpn.carriers.manage')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','dpn.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='dpn.read')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_reject_dpn_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DPN connection audit events are immutable.' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS prevent_dpn_connection_event_update ON dpn_connection_events;
CREATE TRIGGER prevent_dpn_connection_event_update BEFORE UPDATE ON dpn_connection_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_dpn_event_mutation();
DROP TRIGGER IF EXISTS prevent_dpn_connection_event_delete ON dpn_connection_events;
CREATE TRIGGER prevent_dpn_connection_event_delete BEFORE DELETE ON dpn_connection_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_dpn_event_mutation();

CREATE OR REPLACE FUNCTION dreypella_guard_founder_dpn_permissions()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id IN ('dpn.manage','dpn.carriers.manage') THEN
    RAISE EXCEPTION 'Founder Authority DPN access is read-only.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_founder_dpn_permission_escalation ON role_permissions;
CREATE TRIGGER prevent_founder_dpn_permission_escalation BEFORE INSERT OR UPDATE ON role_permissions
FOR EACH ROW EXECUTE FUNCTION dreypella_guard_founder_dpn_permissions();
