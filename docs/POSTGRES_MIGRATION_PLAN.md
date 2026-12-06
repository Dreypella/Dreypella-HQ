# SQLite to Supabase PostgreSQL migration plan

## Objective

Move Dreypella HQ from its local SQLite database to a Supabase Free PostgreSQL database without losing accounts, permissions, organisation records, tasks, approvals, notifications, AI workforce policies, conversations or audit history. Preserve the existing React interface and API behaviour.

The migration is deliberately staged. SQLite remains the active source of truth until PostgreSQL schema parity, service parity, data reconciliation and the full integration suite pass. No production cutover is authorised by this plan.

## Current architecture constraints

- The server opens SQLite through Node.js `node:sqlite` in `server/database/connection.js`.
- Service modules use synchronous `prepare().get()`, `prepare().all()`, `prepare().run()` and `BEGIN IMMEDIATE` calls.
- SQLite-specific migrations include `INSERT OR IGNORE`, `json_valid`, `json_array`, `strftime`, `GLOB`, `COLLATE NOCASE` and SQLite trigger syntax using `RAISE(ABORT)`.
- PostgreSQL operations are asynchronous. The service layer and transaction boundaries must be refactored; changing only the connection string is not compatible.
- The schema includes protected CEO and Founder Authority identities, read-only Founder Authority safeguards, permission scoping, append-only audit/event records and approval-state guards. These are security invariants, not optional implementation details.

## PostgreSQL type and SQL mapping

| SQLite representation | PostgreSQL target | Required application change |
|---|---|---|
| TEXT primary keys / UUID strings | TEXT initially (or UUID only after verified compatibility) | Keep existing identifiers stable |
| TEXT ISO-8601 timestamps | TIMESTAMPTZ | Serialize returned values consistently as ISO-8601 |
| INTEGER boolean flags constrained to 0/1 | BOOLEAN | Replace numeric comparisons and writes with booleans |
| JSON stored in TEXT with `json_valid` | JSONB | Replace JSON string parsing/stringifying at the DB boundary |
| `INSERT OR IGNORE` | `INSERT ... ON CONFLICT DO NOTHING` | Name conflict targets where ambiguity exists |
| `strftime(...,'now')` | `now()` / `CURRENT_TIMESTAMP` | Keep server timestamps consistent |
| `COLLATE NOCASE` | unique index on `lower(email)` | Normalize email lookup and uniqueness |
| `GLOB` | explicit LIKE/regex predicate | Verify wildcard semantics |
| `last_insert_rowid()` / implicit row order | explicit keys and `RETURNING` | Never rely on physical row order |

Do not mechanically translate SQLite DDL. PostgreSQL check constraints, JSONB validation, partial indexes, foreign keys, unique constraints and indexes must be reviewed against the application queries.

## Security invariants to port and test

1. CEO and Founder Authority are separate user identities and cannot share a role assignment.
2. Protected role assignments cannot be deleted or rewritten through ordinary application operations.
3. Founder Authority is read-only and cannot receive additional roles, direct permissions or execution permissions.
4. CEO and Founder Authority accounts cannot be administratively disabled.
5. Security events, task events, workforce events, workspace events, approval records, AI policy reviews, assistant messages/events and permission history remain append-only where currently enforced.
6. A high-impact approval receives one final human decision only; the decision must include the reviewer and a reason.
7. Backend permission checks remain authoritative. UI visibility is not security.
8. Session tokens remain hashed at rest; password hashes and salts are preserved exactly during migration.
9. Department membership and workspace permissions remain independently scoped.
10. New AI identities remain inactive by default; no paid AI provider is enabled.

SQLite triggers must be replaced with PostgreSQL trigger functions and triggers, or equivalent database constraints plus service-level checks where a constraint cannot express the invariant. Any service-level-only control must have an explicit test and documented reason.

## Implementation phases

### Phase 1 — Snapshot and inventory (in progress)

- [x] Add a private SQLite export command.
- [x] Refuse export when SQLite integrity or foreign-key checks fail.
- [x] Include rows, table DDL, column metadata, foreign-key metadata, indexes, triggers, views and migration count.
- [x] Keep exports outside the repository with restrictive directory/file permissions.
- [x] Document that exports contain sensitive authentication and company data.
- [x] Add a CI smoke test for export format and integrity metadata.
- [ ] Run the exporter against the operator's real local database and privately retain the snapshot.
- [ ] Record table counts and a checksum manifest for the retained snapshot.

### Phase 2 — PostgreSQL schema

- [ ] Create versioned PostgreSQL migrations independent of SQLite migration files.
- [ ] Convert every table and index, including the base task schema and migrations 001–017.
- [ ] Convert JSON text columns to JSONB and timestamp columns to a consistent timestamp representation.
- [ ] Recreate all foreign keys, uniqueness rules, check constraints and protected-account/append-only triggers.
- [ ] Seed static roles, permissions, departments and workforce positions idempotently.
- [ ] Verify the resulting schema against a clean Supabase Free project.

### Phase 3 — Asynchronous database adapter and service migration

- [ ] Add a server-only PostgreSQL pool and explicit connection lifecycle.
- [ ] Introduce a small query/transaction interface with parameterized SQL.
- [ ] Refactor authentication, sessions, security audit, organisation/workforce, tasks, interventions, user administration, approvals and workspace services to asynchronous queries.
- [ ] Preserve atomic operations with PostgreSQL transactions and row locking where concurrent updates could conflict.
- [ ] Remove SQLite-only SQL from production paths only after each service has parity tests.
- [ ] Keep the SQLite adapter available for local regression until cutover is accepted.

### Phase 4 — Data import and reconciliation

- [ ] Import parent/reference tables before dependent records in foreign-key order.
- [ ] Preserve user IDs, password hashes, password salts, session revocation state, role/permission grants and all audit history.
- [ ] Use an idempotent import with explicit conflict handling and a transaction strategy that can safely resume.
- [ ] Compare per-table row counts and deterministic content hashes between the source snapshot and PostgreSQL.
- [ ] Verify foreign keys, uniqueness, protected-role constraints and immutable-history behaviour.
- [ ] Test login, session revocation, role/permission checks, tasks, assignments, approvals and workspace workflows against imported data.

### Phase 5 — Release and cutover

- [ ] Run lint, build, API tests, database migration tests and production container smoke tests on the exact release commit.
- [ ] Perform a backup and restore drill for both the SQLite source snapshot and PostgreSQL target.
- [ ] Confirm Supabase Free capacity, inactivity pause behaviour, backup limitations and connection limits.
- [ ] Configure the database connection only as a private server-side secret.
- [ ] Obtain explicit approval for the production cutover.
- [ ] Keep the original SQLite snapshot read-only and recoverable until the PostgreSQL release has been accepted.

## Hosting and cost guardrails

- Supabase Free is the intended PostgreSQL target; stay within its current free-tier limits.
- Do not enable paid compute, paid backups, paid AI APIs, paid hosting, or billing upgrades.
- Render Free's filesystem is ephemeral and must not hold the live database or uploaded company files.
- Do not put a database password, service key or other secret in React/Vite environment variables or source control.
- Do not use a publishable/anon key as a PostgreSQL connection password.
- If the free tier cannot safely support the required uptime, storage or recovery guarantees, pause deployment rather than silently incur charges.

## Supabase target confirmation and remaining operator inputs

- [x] Operator confirmed that the selected Supabase project is dedicated exclusively to Dreypella HQ.
- [ ] Before any remote connection, configure the PostgreSQL connection string through a secure server-side secret/configuration channel. Do not send credentials in chat, commit them to the repository, or expose them through React/Vite environment variables.
- [ ] Confirm the project's current Free-tier limits, region, connection settings and backup/recovery constraints in the Supabase dashboard before running migrations.
- [ ] Run schema creation and validation against the dedicated project only after the migration scripts have passed local tests.

The project confirmation authorizes preparation for this target; it does not authorize a production data import, deployment, or cutover.
