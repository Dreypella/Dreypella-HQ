# Dreypella HQ production readiness checklist

This checklist is an operator release gate. A successful build or a PostgreSQL migration test does not prove that the complete application is ready for production.

## Current blocker

The application still uses SQLite for multiple runtime services. PostgreSQL has 24 ordered migrations, a PostgreSQL client, initial authentication/bootstrap/organisation/approval service ports and integration tests, but the complete application-service migration and authenticated HTTP end-to-end tests have not passed.

The PostgreSQL startup guard refuses to open SQLite when `DREYPELLA_HQ_DATABASE_URL` is configured. CEO and Founder Authority bootstrap now write to PostgreSQL. The backup worker now uses PostgreSQL `pg_dump` only and does not back up SQLite. **Do not deploy or bootstrap real company accounts until the application, bootstrap, jobs and backup all use the same PostgreSQL database.**

## Database and application

- [ ] Complete PostgreSQL conversion of every runtime service and route.
- [ ] Remove `node:sqlite`, `getDatabase()`, SQLite startup migrations and SQLite runtime backup dependencies.
- [ ] Ensure startup, authentication, Founder Authority/CEO bootstrap, application APIs, scheduled jobs and backup worker use one PostgreSQL database.
- [ ] Apply all PostgreSQL migrations to a disposable PostgreSQL 16 database.
- [ ] Start the actual application server against ephemeral PostgreSQL in CI.
- [ ] Create a test owner through the supported bootstrap path.
- [ ] Log in over HTTP and verify the session cookie.
- [ ] Verify unauthorised requests are rejected and authenticated business-module requests are permission-scoped.
- [ ] Restart the server and verify sessions and business data persist.
- [ ] Log out over HTTP and verify the session is revoked.
- [ ] Reconcile source and target data with row counts, checksums, foreign keys and domain-specific invariants.
- [ ] Obtain explicit approval before production database cutover.

## Hosting and security

- [ ] Select and approve an always-on hosting plan and recurring cost.
- [ ] Confirm database region, network access, TLS, connection limits and availability objectives.
- [ ] Put the service behind HTTPS at the hosting layer.
- [ ] Keep database URLs, broker credentials, encryption keys and service tokens in private deployment secrets.
- [ ] Restrict administrative access and verify least-privilege service accounts.
- [ ] Complete external security review, dependency audit, TLS scan and incident-response review.
- [ ] Validate every frontend route, form and responsive layout against the authenticated running API.

## Backup and recovery

- [ ] Configure the PostgreSQL backup worker with the same database URL as the application.
- [ ] Verify custom-format `pg_dump` files and SHA-256 manifests.
- [ ] Configure encrypted off-host copies and retention.
- [ ] Restore a backup into a new isolated PostgreSQL database.
- [ ] Verify restored row counts, migrations, foreign keys and domain invariants.
- [ ] Test recovery objectives, database outage handling and application restart.
- [ ] Confirm no SQLite file is treated as the production source of truth after cutover.

## Corporate systems

- [ ] Certify leadership, Founder Authority separation, Boardroom quorum and resolutions.
- [ ] Certify human workforce lifecycle, AI identity and permission boundaries.
- [ ] Certify executive delegation, durable job execution, retries and escalations.
- [ ] Certify Finance ledger, treasury, FX, bank reconciliation and period close.
- [ ] Certify investment research provenance and human decision approvals.
- [ ] Certify each broker separately in demo environments; Exness, Headway, Assex Markets and bridge/custom providers remain execution-locked until provider-specific order, fill, P&L, position and recovery tests pass. Keep live transmission locked until separately approved.
- [ ] Certify Technology and Innovation release approvals, incidents and rollback.
- [ ] Certify all departmental operating workflows.
- [ ] Certify Dreypella Connect membership-controlled text messaging, group conversations, meeting scheduling and attendance responses. PostgreSQL APIs and the HQ interface are implemented; real-time delivery, private attachment storage/malware scanning, voice/video provider integration and recording-consent workflows remain outstanding.
- [ ] Certify AI voice/avatar consent and policy-scoped tools.
- [ ] Certify DPN device enrolment, revocation, gateway recovery and carrier sponsorship status.

## Data-free connectivity

- [ ] Distinguish encrypted private network access from free mobile data.
- [ ] Complete DPN client configuration provisioning, host firewall/NAT/DNS, automated multi-WAN failover and gateway recovery. Gateway/device/policy/uplink APIs and the HQ interface, WireGuard peer reconciler and authorized-uplink health probes are implemented but require PostgreSQL E2E certification and a configured gateway host.
- [ ] Secure written telecom/ISP agreement before claiming zero-rated or sponsored mobile data. Approved free public/community/institution Wi-Fi may be used without a carrier sponsorship agreement, subject to owner permission and network terms.
- [ ] Verify carrier-side configuration and actual tariff behaviour before publishing availability.
- [ ] Do not claim nationwide or 24/7 coverage until the gateway, upstream links and recovery have been measured.

## Release approval

- [ ] All required CI workflows pass on the exact release commit.
- [ ] All integrated subsystems pass their functional, permission, persistence, failure and recovery tests.
- [ ] Production host and recurring costs are explicitly approved.
- [ ] Database cutover, broker live transmission and carrier-sponsored data each receive their own explicit approval.
