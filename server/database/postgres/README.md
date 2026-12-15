# PostgreSQL migration runner

This directory contains PostgreSQL-only schema migrations for Dreypella HQ. They are deliberately separate from `server/database/schema.sql` and `server/database/migrations/`, which remain SQLite-only.

## Current status

- `migrations/0001_core_tasks.sql` establishes core task operations and append-only task-event protection.
- `migrations/0002_identity_organization.sql` adds users, roles, permissions, sessions, security events, AI employee identities and credentials, departments, workforce positions, department memberships, task assignments, organisational units, posts, appointments and immutable governance history.
- `migrations/0003_finance_accounting.sql` adds the double-entry ledger, CSV bank reconciliation records, immutable reversal links and monthly close records.
- `migrations/0004_boardroom_governance.sql` adds meetings, human attendance, quorum, agenda, resolutions, human-only votes and closed-record immutability.
- `migrations/0005_ai_governance_workspaces.sql` adds operating work items, approvals, notifications, AI policies and reviews, executive assistant conversations, individual staff permissions and AI task run records.
- `migrations/0006_trading_safety.sql` adds encrypted broker-connection metadata, disabled-by-default risk policies, orders, snapshots, positions, execution attempts, fills, risk halts and Founder Authority trading controls. It does not enable broker transmission.
- `migrations/0007_ai_ceo_coordination.sql` adds auditable CEO coordination plans, specialist workstreams, task dependencies, immutable coordination events and human plan/final-output reviews, with Founder Authority approval reserved for high-risk plans and final reports.
- `migrations/0008_trading_evidence_and_instruments.sql` adds daily P&L completeness, fee/swap evidence and instrument quantity/price constraints.
- `migrations/0009_trading_margin_reconciliation.sql` stores independent broker margin/equity reconciliation status.\n- `migrations/0010_trading_position_baselines.sql` adds immutable Founder-approved position baselines for fill-to-broker position reconciliation.
- The application still boots and operates through SQLite. No PostgreSQL runtime adapter switch has been made. CI applies all nine migrations to an isolated PostgreSQL 16 service twice, verifies the migration ledger and tests idempotent re-application. This is schema verification only: it does not migrate production data, connect to Supabase, enable RLS policies or switch the application runtime.

## PostgreSQL runtime data-access foundation

`server/database/postgres-client.js` provides an asynchronous PostgreSQL client with parameterized queries, single-row/multi-row reads, writes and transaction callbacks. It is integration-tested against the isolated PostgreSQL CI service. The CI migration pipeline also imports every exported SQLite row into a transaction-scoped PostgreSQL JSONB staging table and verifies per-row hashes and per-table row-count/hash parity. It is not yet wired as the application's database provider: existing workspace and API services still depend on the synchronous SQLite interface. A full service/repository port and parity review are required before runtime selection or production cutover.

## Commands

List migration filenames and SHA-256 checksums without connecting to a database:

```sh
npm run postgres:migrations:list
```

Apply pending PostgreSQL migrations:

```sh
npm run postgres:migrate
```

The runner requires:
- Node.js 24 (the project's current CI runtime)
- PostgreSQL client tools with `psql` available on PATH
- `DREYPELLA_HQ_DATABASE_URL` set in the server-side shell environment
- An explicit `sslmode=require` or stricter URL parameter

Never put a database URL or password in source control, frontend/Vite variables, issue comments or chat.

## Runner guarantees and limitations

- Migration files are sorted by their four-digit prefix.
- A dedicated `hq_postgres_schema_migrations` ledger stores each filename, SHA-256 checksum and application timestamp.
- A PostgreSQL transaction-scoped advisory lock prevents two copies of this runner from applying concurrently.
- All pending migrations in one run are executed in one transaction; a failure rolls the run back.
- If a previously applied migration's checksum changes, the runner stops rather than silently accepting drift.
- Existing SQLite migration files are not read or executed by this runner.

The runner has not been pointed at the actual Supabase project. First test against a disposable PostgreSQL database and finish translating the complete schema. Connecting to Supabase, importing business data, deploying the app or cutting over production requires a separate reviewed step and explicit operator approval.
