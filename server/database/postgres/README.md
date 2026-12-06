# PostgreSQL migration runner

This directory contains PostgreSQL-only schema migrations for Dreypella HQ. They are deliberately separate from `server/database/schema.sql` and `server/database/migrations/`, which remain SQLite-only.

## Current status

- `migrations/0001_core_tasks.sql` is the first PostgreSQL schema slice. It covers the four core task-operation tables and indexes, and preserves append-only task-event protection.
- The remaining authentication, sessions, permissions, organization, workforce, approvals, governance, AI policy and workspace schema has **not** yet been translated. Do not treat this initial migration as a complete HQ database.
- The application still boots and operates through SQLite. No runtime adapter switch has been made.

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
