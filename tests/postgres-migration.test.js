import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RUNNER = path.join(ROOT, 'scripts', 'migrate-postgres.js')

test('PostgreSQL migration inventory lists ordered files without credentials or a database connection', () => {
  const result = spawnSync(process.execPath, [RUNNER, '--list'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DREYPELLA_HQ_DATABASE_URL: '' },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^0001_core_tasks\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0002_identity_organization\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0003_finance_accounting\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0004_boardroom_governance\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0005_ai_governance_workspaces\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0006_trading_safety\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0007_ai_ceo_coordination\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0008_trading_evidence_and_instruments\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0009_trading_margin_reconciliation\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0010_trading_position_baselines\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0011_multi_broker_catalog\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0012_exness_readonly_catalog_status\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0013_broker_account_type_catalog\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0013_broker_account_type_catalog\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0014_generic_mt5_bridge_status\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0015_exness_event_stream_audit\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0016_dpn_network_foundation\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0017_dreypella_connect_foundation\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0018_ai_voice_identity\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0019_investment_intelligence\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0020_technology_innovation\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0021_department_operating_systems\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0022_finance_treasury_fx\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0023_dpn_gateway_operations\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0024_multi_broker_execution_lock\.sql\s+[a-f0-9]{64}$/m)
  assert.equal(result.stdout.trim().split('\n').length, 24)
  assert.doesNotMatch(result.stdout, /postgres:\/\//i)
})

test('PostgreSQL migration runner refuses a missing database URL before invoking psql', () => {
  const env = { ...process.env }
  delete env.DREYPELLA_HQ_DATABASE_URL
  const result = spawnSync(process.execPath, [RUNNER], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /DREYPELLA_HQ_DATABASE_URL/)
  assert.doesNotMatch(result.stderr, /psql.*not installed/i)
})

test('PostgreSQL identity migration provides auth, organization and scoped task assignment foundations',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0002_identity_organization.sql'),'utf8')
  for(const table of ['users','roles','permissions','user_roles','role_permissions','sessions','security_events','ai_employees','departments','workforce_positions','user_department_memberships','task_assignments','organization_units','workforce_posts','workforce_appointments','workforce_events','hq_governance_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_task_assignment/)
  assert.ok(migration.includes('lower(email)'))
  assert.doesNotMatch(migration,/INSERT OR IGNORE/i)
  assert.doesNotMatch(migration,/is_system_role[^\n]*,1,/i)
})

test('PostgreSQL finance migration preserves ledger, reconciliation, reversal and close controls',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0003_finance_accounting.sql'),'utf8')
  for(const table of ['finance_accounts','finance_journal_entries','finance_journal_lines','finance_bank_statement_lines','finance_journal_reversals','finance_period_closes']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' migration is missing')
  }
  assert.match(migration,/idx_finance_statement_match_unique/)
  assert.match(migration,/prevent_posted_journal_entry_update/)
  assert.match(migration,/prevent_finance_period_close_delete/)
})

test('PostgreSQL Boardroom migration enforces human-only voting and closed-record immutability',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0004_boardroom_governance.sql'),'utf8')
  for(const table of ['boardroom_meetings','boardroom_attendees','boardroom_agenda_items','boardroom_resolutions','boardroom_votes','boardroom_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' migration is missing')
  }
  assert.match(migration,/voter_user_id TEXT NOT NULL REFERENCES users/)
  assert.match(migration,/attendee_type='human' AND user_id IS NOT NULL/)
  assert.match(migration,/prevent_closed_boardroom_resolution_update/)
})

test('PostgreSQL AI governance migration protects Founder Authority and terminal task runs',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0005_ai_governance_workspaces.sql'),'utf8')
  for(const table of ['hq_work_items','hq_approval_requests','hq_notifications','ai_agent_policies','ai_policy_reviews','hq_assistant_conversations','hq_assistant_messages','user_permissions','user_permission_events','ai_task_runs']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' migration is missing')
  }
  assert.match(migration,/prevent_founder_permission_escalation/)
  assert.match(migration,/prevent_protected_user_permission_grant/)
  assert.match(migration,/Completed AI task run records are immutable/)
})

test('PostgreSQL AI CEO migration includes dependencies, delegation and immutable reviews',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0007_ai_ceo_coordination.sql'),'utf8')
  for(const table of ['ai_coordination_plans','ai_coordination_items','task_dependencies','ai_coordination_events','ai_coordination_reviews']) assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' migration is missing')
  assert.match(migration,/dreypella_reject_ai_coordination_audit_mutation/)
  assert.match(migration,/ai\.coordination\.approve/)
})

test('PostgreSQL trading evidence migration stores P&L completeness and instrument constraints',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0008_trading_evidence_and_instruments.sql'),'utf8')
  assert.match(migration,/daily_pnl_complete BOOLEAN NOT NULL DEFAULT FALSE/)
  assert.match(migration,/CREATE TABLE IF NOT EXISTS trading_instruments/)
  assert.match(migration,/quantity_step NUMERIC/)
  assert.match(migration,/price_tick NUMERIC/)
})

test('PostgreSQL trading margin reconciliation migration records matched, pending and mismatch states',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0009_trading_margin_reconciliation.sql'),'utf8')
  assert.match(migration,/margin_reconciliation_status TEXT NOT NULL DEFAULT 'pending'/)
  assert.ok(migration.includes("CHECK(margin_reconciliation_status IN ('pending','matched','mismatch'))"))
})

test('PostgreSQL trading migration keeps execution disabled by default and reserves live controls',()=>{

test('PostgreSQL Founder Authority trigger functions use valid dollar quoting',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0007_ai_ceo_coordination.sql'),'utf8')
  assert.ok(migration.includes('CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()'))
  assert.ok(migration.includes('RETURNS trigger LANGUAGE plpgsql AS $$'))
  assert.ok(migration.includes('$$;'))
})

test('PostgreSQL position baseline migration protects Founder-approved snapshots from mutation',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0010_trading_position_baselines.sql'),'utf8')
  assert.match(migration,/CREATE TABLE IF NOT EXISTS trading_position_baseline_sets/)
  assert.match(migration,/CREATE TABLE IF NOT EXISTS trading_position_baseline_positions/)
  assert.match(migration,/dreypella_reject_trading_position_baseline_mutation/)
})
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0006_trading_safety.sql'),'utf8')
  for(const table of ['trading_broker_connections','trading_risk_policies','trading_orders','trading_events','trading_account_snapshots','trading_positions','trading_execution_attempts','trading_fills','trading_risk_halts']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' migration is missing')
  }
  assert.match(migration,/enabled BOOLEAN NOT NULL DEFAULT FALSE/)
  assert.match(migration,/auto_execute_ai BOOLEAN NOT NULL DEFAULT FALSE/)
  assert.match(migration,/DELETE FROM role_permissions[\s\S]*role_id='ceo'[\s\S]*trading.live.manage/)
  assert.match(migration,/role_id='founder_authority'[\s\S]*trading.risk.manage/)
})


test('PostgreSQL multi-broker migration registers native API and MT4/MT5 bridge providers',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0011_multi_broker_catalog.sql'),'utf8')
  assert.ok(migration.includes("provider IN ('alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom')"))
  assert.match(migration,/CREATE TABLE IF NOT EXISTS trading_broker_catalog/)
  for(const provider of ['alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom']){
    assert.ok(migration.includes("('"+provider+"'"),'Missing provider seed: '+provider)
  }
  assert.match(migration,/automation_allowed=EXCLUDED\.automation_allowed/)
  assert.ok(migration.includes("integration_status IN ('available','bridge_required','manual_only','planned')"))
})


test('PostgreSQL DPN migration stores device identity, least-privilege policies and carrier verification without private keys',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0016_dpn_network_foundation.sql'),'utf8')
  for(const table of ['dpn_gateways','dpn_devices','dpn_access_policies','dpn_device_policy_grants','dpn_connection_events','dpn_carrier_programs']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/public_key_fingerprint TEXT NOT NULL UNIQUE/)
  assert.doesNotMatch(migration,/private_key|preshared_key|privatekey/i)
  assert.match(migration,/dpn\.read/)
  assert.match(migration,/dpn\.manage/)
  assert.match(migration,/Founder Authority DPN access is read-only/)
  assert.match(migration,/DPN connection audit events are immutable/)
  assert.match(migration,/agreement_reference IS NOT NULL AND verified_at IS NOT NULL/)
})


test('PostgreSQL Dreypella Connect migration provides scoped messaging, private file metadata and consent records',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0017_dreypella_connect_foundation.sql'),'utf8')
  for(const table of ['connect_conversations','connect_conversation_members','connect_messages','connect_message_events','connect_files','connect_message_files','connect_meetings','connect_meeting_participants','connect_recording_consents','connect_meeting_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/idx_connect_active_conversation_member/)
  assert.match(migration,/byte_size<=104857600/)
  assert.match(migration,/participant_limit BETWEEN 2 AND 100/)
  assert.match(migration,/connect\.read/)
  assert.match(migration,/connect\.manage/)
  assert.match(migration,/Dreypella Connect audit events are immutable/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
  assert.doesNotMatch(migration,/recording_status TEXT NOT NULL DEFAULT 'recording'/)
})


test('PostgreSQL AI voice migration keeps per-employee identity, consent and tool actions auditable',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0018_ai_voice_identity.sql'),'utf8')
  for(const table of ['ai_employee_visual_profiles','ai_employee_voice_profiles','ai_voice_sessions','ai_voice_session_events','ai_voice_tool_invocations']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/microphone_consent_at TIMESTAMPTZ NOT NULL/)
  assert.match(migration,/audio_storage_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK\(audio_storage_enabled=FALSE\)/)
  assert.match(migration,/ai\.voice\.read/)
  assert.match(migration,/ai\.voice\.manage/)
  assert.match(migration,/AI voice session audit events are immutable/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
})


test('PostgreSQL investment migration stores sourced market evidence and approval-separated decisions',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0019_investment_intelligence.sql'),'utf8')
  for(const table of ['investment_assets','investment_watchlists','investment_watchlist_items','investment_market_observations','investment_research_notes','investment_valuations','investment_decisions','investment_portfolio_positions']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/source_evidence_json JSONB/)
  assert.match(migration,/stale_after>=observed_at/)
  assert.match(migration,/pending_approval/)
  assert.match(migration,/investment\.intelligence\.approve/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
  assert.doesNotMatch(migration,/INSERT INTO trading_orders/)
})


test('PostgreSQL Technology and Innovation migration governs engineering changes and releases',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0020_technology_innovation.sql'),'utf8')
  for(const table of ['engineering_projects','engineering_work_items','engineering_architecture_decisions','engineering_change_requests','engineering_releases','engineering_incidents','engineering_service_inventory','engineering_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/rollback_plan TEXT NOT NULL/)
  assert.match(migration,/source_commit_sha CHAR\(40\) NOT NULL/)
  assert.match(migration,/status<>'deployed' OR deployed_at IS NOT NULL/)
  assert.match(migration,/technology\.release\.approve/)
  assert.match(migration,/Technology and Innovation audit events are immutable/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
})


test('PostgreSQL department operating migration covers core departmental workflows with scoped permissions',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0021_department_operating_systems.sql'),'utf8')
  for(const table of ['sales_contacts','sales_opportunities','sales_activities','marketing_campaigns','marketing_campaign_metrics','hr_employee_records','hr_leave_requests','hr_performance_reviews','hr_training_records','hr_recruitment_candidates','operations_processes','operations_incidents','operations_assets','customer_cases','customer_case_messages','legal_matters','legal_documents','legal_deadlines','research_projects','research_sources','research_findings','business_partners','business_proposals','department_operating_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/hr\.records\.approve/)
  assert.match(migration,/legal\.matters\.manage/)
  assert.match(migration,/business-development\.manage/)
  assert.match(migration,/Department operating audit events are immutable/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
})


test('PostgreSQL treasury migration tracks FX conversion proposals and payment approval without implicit execution',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0022_finance_treasury_fx.sql'),'utf8')
  for(const table of ['finance_fx_rates','finance_fx_conversions','finance_treasury_snapshots','finance_budgets','finance_budget_lines','finance_payables','finance_receivables','finance_payment_requests','finance_treasury_events']){
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS '+table+' ('),table+' table migration is missing')
  }
  assert.match(migration,/pending_approval/)
  assert.match(migration,/executed_at IS NOT NULL AND external_reference IS NOT NULL/)
  assert.match(migration,/finance\.payments\.approve/)
  assert.match(migration,/Finance treasury audit events are immutable/)
  assert.match(migration,/Founder Authority permissions are restricted to read-only oversight/)
})


test('PostgreSQL DPN gateway migration provisions WireGuard peers and lawful uplink inventory',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0023_dpn_gateway_operations.sql'),'utf8')
  for(const field of ['wireguard_interface','wireguard_listen_port','server_public_key','tunnel_network_cidr','tunnel_address']) assert.ok(migration.includes(field),'Missing DPN gateway field: '+field)
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dpn_gateway_uplinks/)
  assert.match(migration,/free_public_wifi/)
  assert.match(migration,/owner_permission_verified_at/)
  assert.match(migration,/terms_accepted_at/)
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dpn_gateway_events/)
  assert.match(migration,/DPN gateway events are immutable/)
  assert.doesNotMatch(migration,/private_key/i)
})

test('PostgreSQL multi-broker execution stays disabled until provider-specific certification',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0024_multi_broker_execution_lock.sql'),'utf8')
  assert.match(migration,/automation_allowed=FALSE/)
  for(const provider of ['exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom']) assert.ok(migration.includes("'"+provider+"'"),'Missing execution lock: '+provider)
  assert.match(migration,/WHERE provider_id IN \('exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom'\)/)
  assert.doesNotMatch(migration,/WHERE provider_id IN \('alpaca','oanda'/)
})
