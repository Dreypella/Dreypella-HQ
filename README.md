# Dreypella HQ

Dreypella HQ is the headquarters operating platform for the Dreypella Group. The application uses a React, TypeScript and Vite frontend and a Node.js HTTP API. The default legacy runtime still uses SQLite. An explicit PostgreSQL runtime mode now serves health, authentication/session, departments and workforce-position reads without loading SQLite, while unported routes return HTTP 501 and PostgreSQL scheduled jobs remain disabled. The full application is not yet cut over.

## Current implementation

- Session authentication, password hashing, login throttling and security event history.
- Organisation registry, department membership and workforce position approvals.
- Workforce posts and appointments with approval and active-identity checks.
- Task creation with due dates, scoped human task access, status filtering, full on-demand task event history, mandatory reasons for every status transition and immutable task events.
- Fourteen persistent operating workspaces covering Executive Office, Finance, Sales & CRM, Marketing, HR, Projects, Research, Reports, Company Memory, Investment, Legal & Compliance, Business Divisions, Operations and Customer Relations. Each workspace supports module-specific metadata fields, input validation, record search, filtered CSV export, immutable per-record event history, status controls and approval links.
- Immutable workspace and workforce event history, linked approval requests that lock records pending human decisions, mandatory reasoned status changes, personal notifications, searchable governance/security/workforce audit history and a persistent CEO assistant command log with transparent deterministic department suggestions.
- AI employee identity registration, policy-gated activation and suspension, module-scoped task delegation, risk-based human approval and auditable draft-only task runs. AI employees cannot complete their own work; external tool adapters remain disabled until individually implemented and certified.
- Formal Boardroom and AI executive meetings with agenda, attendance, configurable human quorum, human-only votes, minutes and immutable governance events.
- Finance double-entry journal controls, cumulative trial balance, period P&L, balance sheet with retained earnings, classified cash-flow reporting, CSV bank-statement import and exact cash-movement matching, immutable reversal links, and monthly period-close gates.
- GPT-Live 1.1 speech-to-speech Voice Studio using browser WebRTC with session creation and SDP exchange handled by the server. The browser never receives the project API key; sessions are configured with storage disabled and no backend tools.
- Separate protected Founder Authority role with read-only oversight permissions, a one-time account bootstrap and database safeguards preventing CEO/Founder Authority role collision or protected role removal.
- Responsive headquarters navigation, separate read-only Founder Oversight dashboard, module workspaces, approval queue, searchable audit history, unread notification filters and AI workforce policy review interface.
- Staff home and user administration: create Staff accounts with temporary passwords, require a password change on first sign-in, securely reset lost staff credentials with forced password replacement, grant a restricted set of individual permissions, assign department memberships and membership roles that define task visibility, revoke sessions after access changes, automatically revoke department task assignments and return affected work to the queue when department access is removed, disable/re-enable ordinary staff accounts, revoke their active task assignments and return affected work to the queue, and record permission changes in immutable audit history.
- Personal account workspace for every authenticated role, with account identity, active permissions and self-service password changes. The password-change endpoint verifies the current credential and revokes other active sessions.
- Integrated production server and Docker image: serves the built frontend, client-side routes, static assets and authenticated API from one origin; runs as a non-root container user, provides an HTTP health check, uses production Secure cookies, supports persistent SQLite volumes and has a CI container smoke test.
- Controlled human task assignment: the CEO can assign or reassign tasks across the organisation, while explicitly authorised department coordinators can assign only within departments where they hold active membership. Assignment permission is separate from permission to change task status. Eligible assignees must be active Staff members in the task's department. Assignment reasons, status transitions and assignee notifications are recorded; AI identities are not assigned or executed by this workflow.
- Human intervention workflow: authorised users can pause eligible tasks for a documented blocker, assign an active department member to resolve it, and either record a resolution that restores the task's previous active state or cancel the task with a reason. Intervention visibility and actions follow the user's task scope.
- Structured Finance, Sales CRM, HR, Marketing, Investment, Legal, Operations, Projects and Customer Relations workspaces: controlled record categories, date and currency validation, currency-separated finance totals, CRM pipeline and follow-up summaries, HR review indicators, legal deadline tracking, operational/project target summaries and customer case tracking. These are internal records and summaries, not bank feeds, reconciled accounts, payroll execution or external case-management integrations.
- Workspace access is module-scoped: Finance access does not grant HR, Legal, Investment or other workspace access. The CEO receives full workspace authority; Founder Authority receives explicit read-only access to each workspace; Staff receive only the module permissions granted to their individual account.
- Department and workforce position catalogue with responsibilities, capabilities, authority boundaries and reasoned one-time human position reviews. Position approval does not appoint an employee; authorised posts and appointments remain separate controlled steps. The Business Divisions workspace also exposes the organisation-unit hierarchy and controlled creation of subsidiaries, divisions and business units, with parent-level validation. The Departments workspace also manages approved workforce posts and reasoned human appointments, using a minimal active-employee directory that excludes the protected Founder Authority identity. Appointment termination is reasoned and audited, and restores the post to vacant status.

- PostgreSQL migration foundation: 24 ordered schema migrations, PostgreSQL authentication/bootstrap/organisation/approval service ports, PostgreSQL-native backup tooling, and an opt-in DPN WireGuard peer-reconciliation agent with lawful free-Wi-Fi uplink inventory and authorized-uplink health probes. Uncertified Exness, Headway, Assex Markets, MT4/MT5 bridge and custom broker execution is explicitly locked pending provider-specific certification. These foundations do not mean the whole API has migrated or a DPN gateway is deployed.

## Important operational boundaries

This is now a deployable application foundation with a single-server and Docker deployment path, but it is not yet a complete production corporate operating system. The operating workspaces currently provide structured records and workflow governance; they are not yet complete domain systems for accounting, payroll, banking, sales automation, customer support, legal filing or investment execution.

AI identities and policy drafts do not connect to a model or execute tools. The CEO command centre persists instructions and offers transparent keyword-based department suggestions only; it is not an AI model and does not route or execute tasks. New AI employees remain inactive. There is no live AI orchestration, provider credential vault, voice interface, external messaging integration or autonomous task execution.

The optional DPN gateway agent manages approved/revoked WireGuard peers on a dedicated interface already configured by a host administrator. It does not create the gateway interface, change host routes, provide automatic multi-WAN failover, or bypass captive portals or carrier billing. Public/community/institution Wi-Fi can be used where its terms and owner permissions allow; zero-rated mobile data still requires carrier-side sponsorship.

The CEO remains the final executive decision-maker. Staff accounts receive only explicitly granted individual permissions; new accounts must change their temporary password before entering HQ. Permission changes revoke existing sessions so users must sign in again. Founder Authority is a separate protected oversight identity and does not inherit CEO execution permissions. Neither AI employees nor staff may use the Founder Authority or CEO role as an impersonation path. Human approval remains required for spending, fund transfers, contracts, legal commitments, sensitive external communications, production/security changes and sensitive employment actions.

The optional OpenAI Responses API adapter is not enabled by default. Calling a hosted AI provider may incur usage charges, so it must remain disabled under the current zero-cost requirement. The CEO assistant's deterministic fallback works without an API key or paid AI service. It cannot execute external actions.

## Requirements and local setup

Requires Node.js 24 (or a compatible release with built-in `node:sqlite`) and npm.

Install dependencies:

```sh
npm install
```

Start the API in one terminal:

```sh
npm run api
```

Start the frontend in another:

```sh
npm run dev
```

Open the local address printed by Vite.

## Single-server deployment mode

Build the frontend and start the integrated Node.js server:

```sh
npm run build
DREYPELLA_HOST=0.0.0.0 NODE_ENV=production npm start
```

The integrated server serves the built React application, client-side routes, static assets and authenticated `/api/` endpoints from one origin.

### AI Personal Assistant configuration

The CEO assistant uses a deterministic department-suggestion fallback without any paid provider. The optional OpenAI adapter is deliberately not configured. Do not add an API key while the project is required to remain entirely free: hosted model calls can incur usage charges. The assistant does not have autonomous tools or permission to execute company actions.

For a private local deployment, set `PORT` to the selected port and `DREYPELLA_DATA_DIR` to a private persistent directory. Place the service behind HTTPS before making it publicly accessible; production mode sets the Secure cookie attribute. If the proxy forwards client IP addresses, set `DREYPELLA_TRUST_PROXY=true` only when that trusted proxy overwrites `X-Forwarded-For`; otherwise leave it unset. Keep the legacy SQLite database private. The current PostgreSQL backup command does not back it up; do not use the legacy SQLite runtime for production records. The default host remains `127.0.0.1` for local development; use `DREYPELLA_HOST=0.0.0.0` only when the hosting environment requires an externally reachable container port.

### Zero-cost hosting status and Render limitation

The included `render.yaml` is a **free preview configuration only**. It selects Render's Free web-service tier, disables automatic deployment and deliberately has no persistent disk. The SQLite directory is placed under `/tmp` to make the non-persistent preview limitation explicit.

**Do not use this Render preview for real company records, staff accounts, uploaded files or operational data.** Render Free web services spin down after 15 minutes of inactivity, and their filesystem is ephemeral: SQLite databases and uploaded files are lost on spin-down, restart or redeploy. Render's free Postgres offering also expires 30 days after creation. Render documents that free services are intended for previews and hobby projects, not production. Free-tier usage limits also apply, and excess outbound bandwidth can result in charges. Therefore, do not create or deploy this service until the account's usage and billing safeguards have been reviewed. No deployment has been performed.

A durable zero-cost public deployment requires a separate persistent database and an application database adapter. This codebase currently uses synchronous Node.js `node:sqlite` and SQLite-specific migrations; it cannot safely be pointed at a hosted Postgres database by changing an environment variable. Supabase currently lists a Free Postgres tier (500 MB), but free projects can pause after one week of inactivity and have no automatic backups on that tier. A PostgreSQL adapter, migration conversion, backup/export plan and end-to-end tests are required before that architecture can safely replace SQLite. Until those changes are complete and verified, use local/private SQLite for actual records and treat Render only as a disposable preview.

The Blueprint does not deploy by itself. Keep automatic deployments disabled. Do not approve a paid plan, persistent disk, database upgrade, paid AI provider, or any other charge.

### Deployment and backup status

The VPS Compose profile is a deployment candidate, not a production-ready release. The application runtime still uses SQLite for many services, while PostgreSQL service migration is incomplete. The PostgreSQL startup guard prevents the server from silently opening SQLite when `DREYPELLA_HQ_DATABASE_URL` is configured.

The protected CEO and Founder Authority bootstrap commands now create accounts in PostgreSQL. Do not run either bootstrap while the application is still using SQLite: the application and bootstrap must use the same database after the full cutover.

The backup command now creates PostgreSQL custom-format dumps. It requires `DREYPELLA_HQ_DATABASE_URL` and `pg_dump`; it does not create a SQLite snapshot and does not protect the current SQLite runtime. Do not rely on this backup command for real company records until the application runtime has completed the PostgreSQL cutover.

For a PostgreSQL backup after cutover:

```sh
npm run backup:db
sha256sum -c /var/backups/dreypella-hq/<backup-file>.dump.sha256
pg_restore --list /var/backups/dreypella-hq/<backup-file>.dump
```

For recovery, restore into a new empty PostgreSQL database first. Never overwrite the live database during a restore drill. Configure encrypted off-host copies separately; a backup stored only on the same VPS is not disaster recovery.

Do not deploy this branch for production operations until the PostgreSQL runtime, bootstrap, scheduled jobs, backups, authenticated HTTP tests and restore procedures all use the same database and pass their release gates.

## Protected account bootstrap

After the application has completed its PostgreSQL runtime cutover, create the CEO account once:

```sh
npm run bootstrap:ceo
```

Create the separate Founder Authority account once:

```sh
npm run bootstrap:founder-authority
```

Both commands require an interactive terminal and a private PostgreSQL database URL. They prompt for credentials without echoing the password, create no login session and cannot be repeated after successful completion. Use different email addresses and unique strong passwords. Do not run these commands against a different database from the application.

## Verification

- `npm run lint`
- `npm run build`
- `npm run test:api`
- `npm run test:postgres-migration`
- `npm run test:postgres-data-access`

A GitHub Actions workflow is configured to install dependencies, audit package vulnerabilities, lint, build the frontend, build and smoke-test the container, run API integration tests and verify PostgreSQL migrations and data access. These checks do not yet certify a complete PostgreSQL application runtime.

## PostgreSQL migration preparation

The legacy SQLite database remains the local development source until the complete PostgreSQL application-service cutover is finished. To create a private, offline migration export:

```sh
npm run export:postgres
```

The exporter runs SQLite integrity and foreign-key checks before writing a versioned JSON snapshot. It includes table rows, column metadata, foreign-key metadata, indexes, triggers, views and the applied migration count. By default the file is written under `$DREYPELLA_DATA_DIR/postgres-migration-exports` (or the default private HQ data directory). Set `DREYPELLA_EXPORT_DIR` to choose another private destination.

The snapshot contains sensitive company information, including account and authentication records. Keep it outside Git, restrict file permissions, encrypt copies transferred off-device, and never paste it into chat or commit it. The export preserves SQLite DDL as reference metadata; it is not itself a PostgreSQL-ready schema or a completed import.

The PostgreSQL migration chain currently contains 22 ordered migrations. It includes identity, organisation, workforce, finance, Boardroom, AI governance, trading safety, DPN device and carrier programme records, Dreypella Connect messaging and meeting records, AI voice identity, investment intelligence, Technology and Innovation governance, departmental operating records and treasury/FX records. Initial PostgreSQL authentication, Founder Authority/CEO bootstrap, organisation registry and task approval service ports have separate integration tests. **These services and schemas are not yet all wired into the live application runtime.**

Do not connect production traffic to Supabase or stop using SQLite until all application services use the same PostgreSQL database, the actual server passes authenticated HTTP end-to-end tests, and verified data reconciliation and restore drills pass. Never use a Supabase publishable/anon key as a database password.

## GPT-Live voice configuration

GPT-Live Voice Studio requires a server-side `OPENAI_API_KEY`. Set `DREYPELLA_LIVE_MODEL` (default `gpt-live-1.1`) and `DREYPELLA_LIVE_VOICE` (default `marin`) only if you need to override the defaults. The authenticated API creates the Live WebRTC session on the server and returns only the SDP answer and opaque session ID; the project API key is never sent to the browser. The session uses client delegation, `store:false`, speech wake and a 10-second idle timeout to enter lower-cost standby; the browser data channel is restricted to session close and approved status/transcript events. No company tool adapters are exposed. Audio travels over WebRTC, transcripts are displayed in the current page, active/standby usage is shown, and Dreypella HQ does not persist the audio or transcript. GPT-Live is billed by active/standby session duration; backend tools are not enabled in this integration. Use HTTPS in production, review the provider project's data controls, and require the user's explicit microphone consent.

## Local database

By default, SQLite data is stored outside the repository at `~/.local/share/dreypella-hq/dreypella-hq.sqlite`. Set `DREYPELLA_DATA_DIR` to override the storage directory. Keep database files and backups outside source control.

Numbered SQL migrations are applied automatically in order. Do not edit or rerun migrations already applied; use a new migration for future schema changes. The current branch includes migrations through 038, including multi-broker catalog, broker account-type, MetaTrader bridge status and Exness event-stream audit changes. Recent migrations add finance reporting, multi-currency ledger account creation, bank reconciliation, immutable journal reversals and period closes; Boardroom quorum, resolutions and immutable votes; and auditable AI task runs. Existing migrations also include linked approval gates for workspace records, reasoned AI policy reviews, individual staff permission grants with immutable grant/revocation history, and safeguards that keep CEO and Founder Authority as separate protected identities. Founder Authority is restricted to read-only oversight and cannot inherit additional roles or permissions. Protected accounts retain authentication lockout protections but cannot be disabled through ordinary account updates.

## Security and deployment

See [the production readiness checklist](docs/PRODUCTION_READINESS.md) and [the always-on VPS deployment guide](docs/production-deployment.md) before approving a production release.

Backend permissions enforce access; frontend visibility is not a substitute for server-side authorisation. The API uses same-origin write protection, HTTP-only SameSite session cookies, bounded JSON request bodies, login throttling and server-side permission checks. In production, terminate HTTPS at the trusted hosting layer and set `NODE_ENV=production` or `DREYPELLA_COOKIE_SECURE=true` so session cookies always include the Secure attribute. Governance and security event records are append-only. Approval requests can receive only one final human decision. CEO and Founder Authority are separate protected role assignments.

This branch has not been merged into the default branch or deployed. Review and verify the complete changes before production use. Never commit passwords, session secrets, API keys or access tokens.

- PostgreSQL schema migrations `0001`–`0022` are applied twice to a disposable PostgreSQL 16 database in CI. The application itself still uses SQLite for many services; PostgreSQL runtime cutover and authenticated HTTP end-to-end certification remain incomplete.
