# PostgreSQL migration runbook

## Safety boundary

The PostgreSQL migration path is separate from the current SQLite runtime. Do not change the production database driver, import real data, deploy, or cut over without explicit approval and a reviewed rollback plan.

The first PostgreSQL migration currently covers only four core task-operation tables. It is not a complete Dreypella HQ schema. The remaining 17 SQLite migrations, seed data, auth/session tables, workforce/governance tables, and service queries still require translation and parity testing.

## Requirements

- Node.js 24 (the repository's current CI runtime).
- PostgreSQL client tools (psql) available on PATH.
- A disposable PostgreSQL database for local testing first.
- A server-side environment variable named `DREYPELLA_HQ_DATABASE_URL`, with an explicit TLS mode such as `sslmode=require`.
- A database role permitted to create the migration ledger, tables, indexes, functions and triggers.

Never put the database URL in source control, a Vite/React variable, a browser bundle, an issue, or chat.

## Inspect migration files without connecting

```sh
npm run postgres:migrations:list
```

This prints the ordered migration filenames and SHA-256 checksums. It does not connect to a database or modify files.

## Apply to a disposable PostgreSQL database

Set `DREYPELLA_HQ_DATABASE_URL` in the local server process environment using your operating system's secure environment/secret mechanism. Do not paste it into a terminal transcript that will be shared.

```sh
npm run postgres:migrate
```

The runner uses `psql` with `ON_ERROR_STOP` and a single transaction. It obtains a PostgreSQL advisory transaction lock, creates `hq_postgres_schema_migrations`, records SHA-256 checksums, skips already-applied migrations, and aborts if an applied migration's contents have changed. A failed migration rolls back the transaction.

The current runner deliberately requires an explicit SSL mode in the connection URL. Confirm the selected mode is supported by the target PostgreSQL provider before use.

## Validate the initial core schema

After the first migration on a disposable database, inspect the following:

- `tasks`, `task_events`, `task_approvals`, `human_interventions` exist.
- The expected status and priority check constraints are present.
- The six task-operation indexes exist.
- Updating or deleting a `task_events` row raises the immutable-history exception.
- Re-running the migration command does not duplicate objects or change the recorded checksum.
- Editing an already-applied migration causes a checksum mismatch and stops the runner.

Do not test immutability using production records.

## Before connecting to Supabase

1. Confirm the dedicated HQ project is the intended project in the Supabase dashboard.
2. Confirm its Free-tier capacity, database region, network access, TLS requirements, backups/recovery options and current usage limits.
3. Take and securely retain an appropriate backup/snapshot if the project contains any data.
4. Apply only after the complete PostgreSQL schema and tests are reviewed.
5. Keep SQLite as the active runtime until all services have a PostgreSQL adapter and end-to-end parity tests pass.

## Not yet implemented

- PostgreSQL versions of SQLite migrations 001–017 and base task schema parity beyond migration 0001.
- Auth, password/session, security audit, workforce, approvals, workspace and executive assistant schema translations.
- PostgreSQL service/repository adapter; current application services still use synchronous SQLite `DatabaseSync`.
- A complete import tool and reconciliation report preserving IDs, password hashes, sessions, approvals and append-only event history.
- Disposable PostgreSQL integration tests in CI.
- Hosting/deployment configuration and cutover/rollback automation.
