# Dreypella HQ: always-on VPS deployment

This is a hardened **single-host deployment profile** for the Node.js application. It is a deployment candidate, not evidence that production has been deployed or certified.

## Current persistence limitation

The application server still initializes and uses its synchronous SQLite runtime for many services. PostgreSQL migrations and initial PostgreSQL service ports now exist, but the complete application-service migration and HTTP end-to-end certification are not complete. The startup guard refuses to open SQLite when `DREYPELLA_HQ_DATABASE_URL` is configured, preventing a misleading dual-database setup.

The backup worker has been moved to PostgreSQL-native `pg_dump` backups. It no longer reads or backs up the SQLite volume. **Until the application itself has completed the PostgreSQL cutover, this backup worker does not protect the SQLite application records. Do not use this profile for real company operations yet.**

Do not set a PostgreSQL URL and assume all application modules are using it. Production cutover requires all modules, startup, bootstrap, scheduled jobs and backups to use the same PostgreSQL database, followed by authenticated end-to-end tests and verified data parity.

## VPS requirements

- An always-on Linux VPS with Docker Engine and the Docker Compose plugin.
- A DNS name pointing to the VPS.
- SSH access restricted to trusted administrators.
- A host firewall allowing SSH and HTTPS only; the application port is bound to loopback.
- Adequate disk space and monitored backups.
- PostgreSQL client tools are included in the runtime image for native backup and restore verification.

## Configure secrets

1. Copy `.env.production.example` to `.env.production`.
2. Set `DREYPELLA_HQ_DATABASE_URL` to the private server-side PostgreSQL connection URL. Use a database password, not a Supabase publishable/anon key.
3. Keep `sslmode=require` or stricter. Use `verify-full` when the required CA trust configuration is available.
4. Generate the trading encryption key with `openssl rand -base64 32`.
5. Replace the placeholder in `.env.production`. The value must decode to exactly 32 bytes.
6. Keep this key stable and back it up securely. If it is lost or changed, encrypted broker credentials cannot be decrypted.
7. Restrict access: `chmod 600 .env.production`.
8. Never commit `.env.production`.

Do not store withdrawal-capable broker credentials. Broker credentials must be restricted to the minimum read/trading permissions required. Keep live order transmission disabled until the separate broker certification and approval gates pass.

Supabase Free may have service limitations and is not a guarantee of always-on production availability. Do not claim 24/7 availability until the chosen database and hosting plan support the required uptime and recovery objectives.

## Start the application

From the repository directory on the VPS:

```sh
cp .env.production.example .env.production
# Edit .env.production and set the database URL and generated encryption key.
chmod 600 .env.production
docker compose -f compose.vps.yaml build
docker compose -f compose.vps.yaml up -d
docker compose -f compose.vps.yaml ps
curl --fail http://127.0.0.1:8787/api/health
```

The application listens on loopback port 8787. Do not change the port binding to `0.0.0.0:8787`. The Compose profile enables `DREYPELLA_TRUST_PROXY=true` because only the local reverse proxy can reach that port; do not expose the application port publicly while this setting is enabled. General request throttling and login-attempt throttling have separate limits.

## HTTPS reverse proxy

Terminate TLS at a maintained reverse proxy on the VPS. For a host-installed Caddy service, a site block can use:

```caddy
hq.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8787
}
```

Replace `hq.example.com` with the real DNS name. Ensure the proxy forwards the original host and client protocol safely. Do not enable arbitrary forwarded-header trust in the application; the proxy and host firewall must prevent direct access that could spoof those headers.

## PostgreSQL backups and recovery

- The backup worker runs `pg_dump --format=custom` once every 24 hours using the same `DREYPELLA_HQ_DATABASE_URL` supplied to the application.
- Backup files are created with restrictive permissions, accompanied by SHA-256 manifests, and retained locally for 30 days by default.
- The backup worker does not mount the application SQLite data volume and cannot silently produce a second SQLite backup.
- Verify a backup with `sha256sum -c <backup-file>.sha256` and `pg_restore --list <backup-file>`.
- A local backup on the same VPS is not disaster recovery. Configure encrypted off-host copies and test restoration to an isolated PostgreSQL database before relying on the backup.
- Keep database backup credentials server-side and restrict them to the minimum permissions needed for `pg_dump`.
- Inspect scheduled backup logs with `docker compose -f compose.vps.yaml logs backup`.

## Optional DPN WireGuard gateway agent

The opt-in `dpn` profile reconciles approved and revoked device peers against a dedicated WireGuard interface that an administrator has already configured on the Linux host. It does not create the interface, hold private keys, change host routes, configure NAT/DNS, or bypass hotspot authentication.

Free public, community or institution Wi-Fi may be an uplink when its terms permit the use and the owner has granted any required permission. Complete captive portals normally. The agent does not defeat quotas, access controls or carrier billing. Carrier-sponsored mobile data remains a separate agreement and carrier-side configuration.

After registering a gateway, configuring its host WireGuard interface, recording its public endpoint/key and tunnel subnet, and approving devices with unique public keys/fingerprints and host tunnel addresses, set `DPN_GATEWAY_CODE` in the private environment and start:

```sh
docker compose -f compose.vps.yaml --profile dpn up -d --build dpn-gateway
docker compose -f compose.vps.yaml logs -f dpn-gateway
```

The gateway agent uses host networking and the `NET_ADMIN` capability to manage only the configured DPN interface. It must not be enabled on a host until the interface is dedicated to DPN and the network administrator has reviewed the configuration. Multi-WAN failover and client provisioning are not yet certified.

## Optional Exness demo event worker

The PostgreSQL-backed Exness event worker is disabled by default behind the Compose `trading` profile. It reads only verified Exness paper/demo connections from PostgreSQL and persists deduplicated events and connection state to that same database.

Enable it only after the application PostgreSQL cutover, the trading encryption key, provider API credentials and a verified demo account are in place:

```sh
docker compose -f compose.vps.yaml --profile trading up -d exness-events
docker compose -f compose.vps.yaml logs -f exness-events
```

It is not a broker order-execution service. Do not enable it as evidence that Exness execution or the full Trading Department is certified.

## Operations

- Monitor `/api/health`, database connectivity, disk space, container restarts and application logs.
- Keep database and application secrets out of source control and logs.
- Test restore, session revocation, gateway recovery and broker reconciliation before production use.
- Apply OS and Docker security updates promptly.
- Review authentication, access permissions, audit events and failed-login activity regularly.

## Production gates still required

- Complete the PostgreSQL application-service migration and verify data parity against a production-like dataset before multi-instance hosting.
- Start the actual server against ephemeral PostgreSQL in CI; create a test owner; test login, authenticated and unauthorised requests, module permissions, restart persistence and logout over HTTP.
- Move all scheduled jobs and bootstrap operations onto the same PostgreSQL runtime.
- Add and test encrypted off-host backup retention and restore procedures.
- Run external security review, TLS scan, dependency audit and authenticated end-to-end tests.
- Validate every frontend route and form against the running API at desktop, tablet and mobile widths.
- Certify broker-specific account snapshots, order/deal history, daily P&L, position reconciliation and reconnect recovery in demo environments.
- Obtain explicit approval before production database cutover or enabling any live broker transmission.

GitHub Pages remains a static design preview only; it is not the authenticated, always-on HQ application host.
