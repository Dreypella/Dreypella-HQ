# PostgreSQL migration source inventory

## Scope reviewed

This inventory was prepared from the SQLite source files on `sync/local-workforce-foundation`. The source contains the base task schema plus 17 ordered SQLite migrations. It is an implementation checklist, not a PostgreSQL schema and not evidence that the target database has been changed.

## Ordered SQLite migration inventory

| Migration | Main objects introduced or changed |
|---|---|
| 001 `auth_foundation` | roles, permissions, users, user_roles, role_permissions, AI employees and credentials, sessions, security events |
| 002 `organization_registry` | departments and workforce_positions; static registry data |
| 003 `department_memberships_and_task_scope` | user_department_memberships, department_membership_events, task_assignments; task department scope |
| 004 `workforce_foundation` | organization_units, workforce_posts, workforce_appointments, workforce_events |
| 005 `workforce_position_approvals` | workforce_position_reviews and workforce event history changes |
| 006 `hq_operating_modules` | hq_work_items, hq_work_item_events, hq_approval_requests, hq_notifications, ai_agent_policies |
| 007 `hq_governance_audit` | hq_governance_events |
| 008 `immutable_hq_approvals` | approval update/delete guards |
| 009 `founder_authority_role` | Founder Authority role and protected CEO/Founder role-separation guards |
| 010 `protected_role_update_guard` | protected role update guard |
| 011 `protected_account_status_guard` | protected account disable guard |
| 012 `protected_account_disable_only` | revised protected account disable guard |
| 013 `founder_authority_readonly_guard` | prevents additional Founder Authority roles and permission escalation |
| 014 `ai_policy_reviews` | ai_policy_reviews and immutable review guards |
| 015 `executive_assistant_conversations` | hq_assistant_conversations, hq_assistant_messages, hq_assistant_events |
| 016 `individual_staff_permissions` | user_permissions and user_permission_events; protected-user permission guards |
| 017 `workspace_scoped_permissions` | workspace-scoped permission changes and Founder Authority permission escalation guard |

The base schema in `server/database/schema.sql` also creates `tasks`, `task_events`, `task_approvals`, and `human_interventions`. The SQLite migration ledger is `schema_migrations`.

## Translation hotspots found in source

The migration files use SQLite-specific constructs that must be translated intentionally rather than copied into PostgreSQL:

- JSON validation and defaults: `json_valid`, `json_array`; target should use JSONB with equivalent checks/defaults.
- Case-insensitive email uniqueness: `COLLATE NOCASE`; target should use normalized email values and/or a unique index on `lower(email)`.
- Idempotent seed statements: `INSERT OR IGNORE`; target should use explicit `ON CONFLICT` targets.
- Time expressions: `strftime`; target should use `now()` / `CURRENT_TIMESTAMP` with TIMESTAMPTZ.
- Pattern matching: `GLOB`; target needs a deliberate equivalent with tests for the original pattern semantics.
- Trigger aborts: `RAISE(ABORT)`; target requires PostgreSQL trigger functions that raise exceptions, preserving the original protected-account and append-only behavior.

## Required PostgreSQL migration structure

1. Create a new independent migration ledger (for example, `hq_schema_migrations`) and never point the SQLite runner at PostgreSQL SQL.
2. Use ordered, immutable PostgreSQL migration files corresponding to the base schema and SQLite migrations 001–017.
3. Translate each table, constraint, index, seed and trigger; do not assume a one-file-to-one-file conversion is always sufficient.
4. Add PostgreSQL integration tests for every protected-role, Founder Authority read-only, immutable-history and approval invariant.
5. Run migrations against a disposable local PostgreSQL instance before any Supabase connection.
6. Keep the SQLite adapter and source database unchanged until parity tests and a reviewed import/reconciliation plan pass.

## Open implementation checks

- Confirm all tables, indexes, foreign keys, unique constraints, views and triggers from the complete SQLite export; source DDL is authoritative.
- Review all service SQL and transaction boundaries before designing the asynchronous PostgreSQL adapter.
- Verify the actual local SQLite export privately. It may contain password hashes, session state and company records; it must never be committed.
- Verify Supabase Free limits and recovery constraints in the dashboard before connecting.
- No production data import, hosting deployment, or cutover is authorised by this inventory.
