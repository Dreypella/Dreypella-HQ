# PostgreSQL migration runner

This directory contains PostgreSQL-only schema migrations for Dreypella HQ. They are separate from `server/database/schema.sql` and `server/database/migrations/`, which remain SQLite-only.

## Migration inventory

The current branch contains 24 ordered PostgreSQL migrations:

1. `0001_core_tasks.sql` — tasks, approvals and human interventions.
2. `0002_identity_organization.sql` — users, roles, permissions, sessions, security events, AI identities, departments and workforce.
3. `0003_finance_accounting.sql` — double-entry ledger, bank reconciliation, reversals and period close.
4. `0004_boardroom_governance.sql` — meetings, attendance, quorum, resolutions, human-only votes and immutable records.
5. `0005_ai_governance_workspaces.sql` — workspaces, approvals, notifications, AI policies, permissions and task runs.
6. `0006_trading_safety.sql` — broker connections, disabled-by-default risk policies, orders, snapshots, positions, execution attempts, fills and risk halts.
7. `0007_ai_ceo_coordination.sql` — CEO coordination plans, dependencies, reviews and audit history.
8. `0008_trading_evidence_and_instruments.sql` — daily P&L completeness, fee/swap evidence and instrument constraints.
9. `0009_trading_margin_reconciliation.sql` — independent broker margin/equity reconciliation.
10. `0010_trading_position_baselines.sql` — immutable position baselines.
11. `0011_multi_broker_catalog.sql` — broker catalog and integration eligibility.
12. `0012_exness_readonly_catalog_status.sql` — Exness read-only status.
13. `0013_broker_account_type_catalog.sql` — broker account types.
14. `0014_generic_mt5_bridge_status.sql` — authenticated read-only MT5 bridge status.
15. `0015_exness_event_stream_audit.sql` — Exness event stream and event audit.
16. `0016_dpn_network_foundation.sql` — DPN gateways, devices, policies, grants and carrier programme verification.
17. `0017_dreypella_connect_foundation.sql` — Connect conversations, messages, attachments and meetings.
18. `0018_ai_voice_identity.sql` — AI employee voice and visual identity records.
19. `0019_investment_intelligence.sql` — assets, research, valuations, decisions and positions.
20. `0020_technology_innovation.sql` — engineering projects, releases, incidents and architecture decisions.
21. `0021_department_operating_systems.sql` — department-specific CRM, HR, operations, legal, research and customer records.
22. `0022_finance_treasury_fx.sql` — treasury, FX, budgets, payables, receivables and payment approvals.
23. `0023_dpn_gateway_operations.sql` — WireGuard peer metadata, tunnel addresses, lawful uplink inventory and immutable gateway events.
24. `0024_multi_broker_execution_lock.sql` — disables uncertified Exness, Headway, Assex Markets, MT4/MT5 bridge and custom order execution.

## Current runtime boundary

The default application runtime still uses SQLite for the legacy API and scheduled jobs. An explicit PostgreSQL runtime mode now exists in `server/index.js`; it loads no SQLite modules and currently enables only health, login/session/logout/password change, departments and workforce-position reads, and DPN device/gateway/policy/uplink management. All other API modules return HTTP 501 until their PostgreSQL services and routes are ported. PostgreSQL-mode scheduled sweeps are deliberately disabled rather than running SQLite jobs against a PostgreSQL deployment. Do not treat this limited mode as a production cutover.

The PostgreSQL backup worker uses PostgreSQL-native `pg_dump` only. Until the full application cutover is complete, that worker does not back up the SQLite records currently used by the application. Do not treat it as production data protection yet.

## PostgreSQL runtime data-access foundation

`server/database/postgres-client.js` provides asynchronous parameterized queries, single-row/multi-row reads, writes and transaction callbacks. Authentication/bootstrap/organisation/approval service ports and selected trading workers use this client. The main API and many business services remain SQLite-dependent. A full repository/service conversion, route rewiring, PostgreSQL scheduled-job conversion and data parity review are still required before production cutover. The PostgreSQL safety workflow now starts the actual PostgreSQL-mode HTTP server and tests login, permission allow/deny, department/workforce access, session persistence across process restart and logout.

## DPN gateway component

The optional DPN gateway agent reconciles approved devices with active policy grants against a dedicated, pre-configured WireGuard interface. It removes revoked or unapproved peers, preserves unrelated peers, records immutable events and probes only uplinks whose terms and required owner permissions have been recorded. It does not create the WireGuard interface, store private keys, change host routes, perform automatic multi-WAN failover, or bypass captive portals or carrier billing. Public/community/institution Wi-Fi can be used where the network owner and terms permit it; zero-rated mobile data still requires a carrier agreement and carrier-side configuration.

## Broker execution boundary

Alpaca and OANDA have existing native order adapters. Exness, Headway, Assex Markets, MT4/MT5 bridge and custom providers remain explicitly execution-locked pending provider-specific demo certification, fill/deal history, daily P&L, position reconciliation and reconnect recovery. Live order transmission remains separately disabled and requires explicit approval.

## Commands

List migration filenames and SHA-256 checksums without connecting to a database:

```sh
npm run postgres:migrations:list
```

Apply pending PostgreSQL migrations:

```sh
npm run postgres:migrate
```

The runner requires Node.js 24, PostgreSQL client tools with `psql` on PATH, `DREYPELLA_HQ_DATABASE_URL` set in the server-side environment and `sslmode=require` or stricter. Never put a database URL or password in source control, frontend/Vite variables, issue comments or chat.

## Runner guarantees and limitations

- Migration files are applied in filename order.
- A dedicated `hq_postgres_schema_migrations` ledger records applied migrations and checksums.
- Each migration is applied transactionally; a checksum mismatch stops the runner.
- Reapplying the runner is idempotent for already-applied migrations.
- The CI PostgreSQL 16 service applies all 24 migrations and tests the PostgreSQL data-access layer.
- Schema tests do not prove that the full HQ API uses PostgreSQL or that production data has been migrated.
