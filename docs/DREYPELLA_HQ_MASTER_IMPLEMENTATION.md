# Dreypella HQ master implementation and certification plan

## Purpose

Dreypella HQ is the Group's secure corporate operating platform. It is not complete when a navigation item or dashboard exists. Every capability below must have a working server-side workflow, persistence, access control, audit history, automated tests and operator documentation.

This document is the acceptance baseline for completing the existing product without replacing working modules or weakening existing controls.

## Non-negotiable operating principles

- The Group CEO is the executive decision-maker. Founder Authority is a separate protected, read-only oversight identity.
- Human approval remains mandatory for spending, transfers, contracts, legal commitments, sensitive external communications, employment decisions, production/security changes and live trading.
- AI employees never impersonate a human, CEO or Founder Authority.
- Least privilege applies to users, departments, AI identities, integrations, network access and service accounts.
- All company records must share one authoritative persistent database. No module may silently fall back to a second database.
- Every consequential action must be attributable, timestamped and auditable.
- External integrations remain disabled until credentials, scopes, provider terms, failure handling and tests are approved.
- A preview build is not a production deployment. A catalog entry is not a working integration. A saved proposal is not an executed action.
- Keep the operating cost at the accepted zero-budget baseline wherever possible. Never silently activate paid infrastructure or paid AI usage.

## Delivery tracks and acceptance gates

### 1. Corporate leadership and governance

Complete the protected CEO and Founder Authority identities, executive authority matrix, board and committee membership, appointment register, meeting papers, agendas, attendance, quorum, voting, resolutions, minutes, signatures/approval evidence, immutable audit history and governance reporting.

Acceptance:
- Automated tests prove CEO and Founder Authority separation.
- Founder Authority cannot perform executive mutations or grant itself permissions.
- Board quorum, voting eligibility, resolution finalisation and immutable records are tested.
- Every approval records the actor, scope, decision, reason and timestamp.

### 2. Human and AI workforce

Complete the 15-department registry, workforce positions, posts, appointments, employee lifecycle, recruitment, onboarding, training, performance reviews, leave, disciplinary workflow, offboarding, access revocation, AI identity directory, AI policies, credential references, capability declarations and workforce reporting.

Acceptance:
- Vacant posts, appointments and AI identities are distinct states.
- No AI employee is active by default.
- Role and department access is checked on every API operation.
- Offboarding and role changes revoke sessions and outstanding assignments.
- AI identities cannot acquire human-only permissions.

### 3. Executive coordination and delegation

Complete executive instruction intake, intent classification, department routing, task decomposition, dependency graphs, workload-aware assignment, durable queueing, retries, escalation, progress reporting, verification, approval requests and closure.

Acceptance:
- A task can be traced from executive instruction to approved output.
- Queue state survives restart.
- Failed or timed-out jobs are not silently marked complete.
- External actions are separately authorised and idempotent.
- CEO decisions and human approval boundaries remain enforced.

### 4. Finance, accounting and treasury

Complete the general ledger, journals, trial balance, income statement, balance sheet, cash flow, budgeting, receivables, payables, treasury accounts, cash positioning, bank statement ingestion, matching, reconciliation, FX rate sources, realised/unrealised FX, multi-currency consolidation, period close, approvals and audit reporting.

Acceptance:
- Every posted journal balances and is immutable; corrections use reversals.
- Currency is never silently mixed. FX conversion stores rate, source, timestamp and base/quote currencies.
- Bank reconciliation reports matched, unmatched, duplicate and disputed entries.
- No bank transfer or payment is sent without a separate authorised integration and approval.
- Restore and ledger-integrity tests pass.

### 5. Investment intelligence

Complete watchlists, asset coverage, market-data provenance, research notes, fundamental analysis, technical analysis, valuation assumptions, risk assessment, scenario analysis, investment pipeline, due diligence, committee decisions, portfolio exposure, performance and periodic review.

Acceptance:
- Every price, indicator and research datum carries source and timestamp.
- Delayed, stale and unavailable data are labelled.
- Research recommendations are distinguishable from orders.
- Investment execution is impossible without separately approved trading permissions.

### 6. Multi-broker Trading Department

Support provider-neutral account, instrument, order, position, fill, transaction, margin, fee, financing and reconciliation contracts. The required broker scope includes Exness, Headway, Assex Markets and other eligible providers, not only Alpaca and OANDA.

Acceptance for each broker:
- Provider due diligence and terms/jurisdiction checks.
- Secure server-side credential storage and least-privilege scopes.
- Demo account verification and instrument metadata.
- Complete daily P&L evidence, including fees, commissions, swaps/financing and balance operations.
- Position, order, fill and margin reconciliation.
- Idempotent create/amend/cancel/close operations and reconnect recovery.
- Automated demo end-to-end tests and emergency-stop tests.
- Separate explicit Founder Authority and human approval for live transmission.
- No provider is called execution-ready merely because it appears in the broker catalogue.

### 7. Technology and innovation

Complete engineering intake, requirements, repository/project tracking, architecture decisions, code review, CI, release approvals, vulnerability management, dependency updates, environment inventory, observability, incident response, asset inventory, research pipeline and innovation experiments.

Acceptance:
- Production changes require reviewed releases and rollback plans.
- Secrets never enter source control or frontend bundles.
- Security and dependency scans run in CI.
- Incidents, changes and releases have durable audit records.

### 8. All other departmental operating systems

Complete Sales/CRM, Marketing, HR, Operations, Customer Relations, Legal & Compliance, Research & Intelligence, Business Development, Projects, Division Operations and other registered departments.

Acceptance:
- Each department has defined processes, forms, state transitions, ownership, SLAs, reporting, permissions and audit history.
- A generic record list alone does not count as a complete department system.
- Department managers cannot read unrelated restricted workspaces.

### 9. Dreypella Connect and collaboration

Complete secure direct messages, group conversations, department/project channels, announcements, searchable history, file storage and sharing, voice messages, notifications, presence, meeting scheduling, video/voice meetings, screen sharing, participant controls, meeting notes, consent-based recording/transcription and export.

Acceptance:
- Server-side membership checks protect every conversation, file and meeting.
- Files are malware-scanned where supported, size-limited, access-controlled and audited.
- Recording and transcription require explicit participant notice/consent and retention rules.
- Meeting participant capacity is load-tested; the planned 100-participant target is not claimed before tests prove it.
- Messaging, file storage and media services have documented retention and backup policies.

### 10. Voice and human-like AI interaction

Complete per-employee visual identity, accessible avatar presentation, speech input/output, turn-taking, interruption, captions, device permissions, language/voice configuration, session controls and authenticated, policy-scoped access to HQ tools.

Acceptance:
- Voice sessions cannot bypass API permissions.
- AI tool calls use the same authorisation and audit path as the web application.
- Microphone/camera consent is explicit.
- Provider costs and data handling are visible; paid providers remain disabled unless approved.
- No face/voice impersonation of real people.

### 11. Secure persistent company-wide records

Complete one authoritative PostgreSQL runtime, translated schema and migrations, transactional services, session persistence, append-only audit controls, encrypted secrets, access reviews, retention and deletion policies, file metadata/storage, disaster recovery and restore drills.

Acceptance:
- No runtime import or use of SQLite remains.
- Bootstrap, application startup, API, scheduled jobs and backups use the same PostgreSQL database.
- CI starts the actual server on ephemeral PostgreSQL, creates a test owner, logs in over HTTP, tests authorised/unauthorised access and module permissions, restarts the server, verifies persistence and tests logout.
- No production cutover until data parity and restore evidence pass.

### 12. Production hosting, monitoring, backup and recovery

Complete approved always-on hosting, HTTPS, secrets management, health/readiness checks, metrics, structured logs, alerting, database connection monitoring, job monitoring, automated encrypted backups, off-host retention, restore drills, patching, incident response and rollback.

Acceptance:
- Production host and recurring costs are explicitly approved.
- Persistent storage and database backups are independent of the app container.
- Backup freshness and restore success are monitored.
- A documented recovery test restores into an isolated environment.
- No production deployment is claimed until a real deployment and health check are verified.

### 13. Dreypella Private Network (DPN) and data-free connectivity

DPN is a first-class HQ service for secure employee access across Nigerian cities and devices. It is separate from public internet access and does not itself create free mobile data.

Complete:
- Central control plane and private gateway.
- Per-employee/device identity, approval, revocation and access policies.
- Encrypted WireGuard-compatible tunnels with split-tunnel routing.
- Device inventory, key rotation, connection status and audit events.
- Multi-WAN/failover design where the gateway has more than one upstream.
- Secure remote access to authorised HQ services only.
- A future sponsored/company-funded data programme with telecom/ISP partners.

Acceptance:
- Unauthorised and revoked devices cannot connect.
- Private services are not exposed to the public internet through the tunnel.
- DNS, routes, device posture, key rotation and gateway recovery are tested.
- DPN uptime and coverage claims are measured, not assumed.
- Zero-rated or sponsored mobile data is not claimed until a telecom/ISP contract and live carrier configuration are verified.
- The ₦0 baseline is preserved: no paid gateway, carrier bundle, hosting or subscription is activated without explicit approval.

## Release policy

A subsystem is complete only when implementation, permission tests, API tests, UI tests, persistence tests, failure/recovery tests and operator documentation all pass on the same commit. The full HQ release requires all tracks above to pass and an explicit production release approval. Existing production data must never be overwritten or discarded as a shortcut.
