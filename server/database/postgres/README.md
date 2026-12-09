# PostgreSQL migration runner

This directory contains PostgreSQL-only schema migrations for Dreypella HQ. They are deliberately separate from `server/database/schema.sql` and `server/database/migrations/`, which remain SQLite-only.

## Current status

- `migrations/0001_core_tasks.sql` establishes core task operations and append-only task-event protection.
- `migrations/0002_identity_organization.sql` adds users, roles, permissions, sessions, security events, AI employee identities and credentials, departments, workforce positions, department memberships, task assignments, organisational units, posts, appointments and immutable governance history.
- Approvals, AI policies and assistant conversations, individual staff grants, workspace records, trading, finance, Boardroom and AI task-run schemas still need PostgreSQL migrations. Do not treat this migration chain as a complete HQ database.
- The application still boots and operates through SQLite. No PostgreSQL runtime adapter switch has been made, and the new PostgreSQL migration has only been statically verified in CI; it has not yet been applied to a disposable PostgreSQL instance.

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
