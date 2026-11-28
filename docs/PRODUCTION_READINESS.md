# Dreypella HQ production readiness checklist

This checklist is for the operator who deploys the reviewed HQ branch. Passing CI verifies the application build, integration tests and container smoke test; it does not replace a production security review or an operational restore drill.

## 1. Review and release

- [ ] Review the complete diff on `sync/local-workforce-foundation`.
- [ ] Confirm the intended release commit and merge target.
- [ ] Obtain explicit approval before merging or deploying.
- [ ] Do not deploy the development branch directly as the permanent production release.
- [ ] Attach the approved official Dreypella logo artwork before the final branding pass.

## 2. Hosting and transport security

- [ ] Use Node.js 24 or the provided Docker image.
- [ ] Put the service behind HTTPS at the hosting layer. Do not expose the application over public plain HTTP.
- [ ] Set `NODE_ENV=production`, `PORT`, `DREYPELLA_HOST=0.0.0.0` and a persistent `DREYPELLA_DATA_DIR`.
- [ ] Mount persistent private volumes for `/data` and `/backups`.
- [ ] Set `DREYPELLA_BACKUP_DIR=/backups` when using the separate Docker backup volume.
- [ ] Configure `DREYPELLA_TRUST_PROXY=true` only if the trusted reverse proxy overwrites `X-Forwarded-For`; otherwise leave it unset.
- [ ] Ensure the reverse proxy preserves the public Host header and forwards requests to the application port.
- [ ] Keep the SQLite data and backup volumes private; never mount them into a public static file server.

## 3. Protected accounts and permissions

- [ ] Bootstrap the CEO account once using `npm run bootstrap:ceo`.
- [ ] Bootstrap the separate Founder Authority account once using `npm run bootstrap:founder-authority`.
- [ ] Use separate email addresses and unique strong passwords for both protected accounts.
- [ ] Verify the Founder Authority account has read-only oversight and cannot approve, manage users, or execute CEO actions.
- [ ] Verify the CEO account has the intended executive permissions.
- [ ] Create Staff accounts only for named personnel and grant the minimum individual permissions required.
- [ ] Confirm each Staff member's department memberships and membership roles.
- [ ] Test a read-only account, a department coordinator and an assigned task owner before inviting the wider team.
- [ ] Confirm all temporary Staff passwords are changed on first sign-in.

## 4. Database and recovery

- [ ] Confirm the SQLite database is stored on a persistent private volume.
- [ ] Run `npm run backup:db` after initial bootstrap and before major configuration changes.
- [ ] Copy backups to a separate protected off-host location on a regular schedule.
- [ ] Encrypt off-host backup copies and restrict access to authorised operators.
- [ ] Perform a restore drill in a separate environment before the first production release.
- [ ] Confirm the restored database passes `PRAGMA integrity_check` and retains the expected schema migrations.
- [ ] Document the owner responsible for backup monitoring and recovery.

## 5. Integrations and operational boundaries

- [ ] Choose an AI model provider and approved model before enabling live AI reasoning. The current CEO assistant is deterministic and does not call a model.
- [ ] Supply provider credentials only through server-side environment secrets. Never store API keys in the frontend, repository or ordinary workspace records.
- [ ] Review the data that may be sent to an external AI provider before enabling the integration.
- [ ] Treat email, messaging, banking, payroll, legal filing, investment execution and external task automation as separate integrations requiring explicit authorisation.
- [ ] Keep AI employees inactive until their policies, scopes and human approval boundaries are reviewed.
- [ ] Do not allow AI policies to authorise payments, contracts, legal commitments or production changes.

## 6. Verification

The CI workflow must pass all of these checks on the exact release commit:

- [ ] Dependency installation and `npm audit --audit-level=high`.
- [ ] Oxlint.
- [ ] TypeScript and Vite production build.
- [ ] Production Docker image build.
- [ ] Container smoke test, including health endpoint, static frontend, non-root runtime and writable backup volume.
- [ ] API integration tests, including authentication, permissions, protected roles, task assignment, interventions, audit history and SQLite backup integrity.

A successful CI run is necessary, but not sufficient, for production approval. Complete the hosting, access, backup and integration decisions above before enabling real company operations.
