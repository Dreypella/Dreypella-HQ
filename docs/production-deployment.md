# Dreypella HQ: always-on VPS deployment

This is a hardened **single-host deployment profile** for the current Node.js application. It is a deployment candidate, not evidence that production has been deployed or certified.

## Current persistence limitation

The application server still initializes and uses its synchronous SQLite database. The PostgreSQL client and migration/parity checks exist, but the application service layer has not completed its PostgreSQL cutover. This profile therefore persists SQLite in a dedicated Docker volume. Do not set a Supabase database URL and assume the application is using it. Do not run multiple application replicas against this SQLite volume.

Use this profile for an isolated staging deployment or a controlled single-instance pilot only until PostgreSQL service-layer migration, production data parity, backup/restore and failover tests are certified.

## VPS requirements

- An always-on Linux VPS with Docker Engine and the Docker Compose plugin.
- A DNS name pointing to the VPS.
- SSH access restricted to trusted administrators.
- A host firewall allowing SSH and HTTPS only; the application port is bound to loopback.
- Adequate disk space and monitored backups.

## Configure secrets

1. Copy `.env.production.example` to `.env.production`.
2. Generate a key with `openssl rand -base64 32`.
3. Replace the placeholder in `.env.production`. The value must decode to exactly 32 bytes.
4. Keep this key stable and back it up securely. If it is lost or changed, encrypted broker credentials cannot be decrypted.
5. Restrict access: `chmod 600 .env.production`.
6. Never commit `.env.production`.

Do not store withdrawal-capable broker credentials. Broker credentials must be restricted to the minimum read/trading permissions required. Keep live order transmission disabled until the separate broker certification and approval gates pass.

## Start the application

From the repository directory on the VPS:

```sh
cp .env.production.example .env.production
# Edit .env.production and set the generated encryption key.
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

## Operations and recovery

- Monitor `/api/health`, disk space, container restarts and application logs.
- The Compose `backup` worker creates a SQLite snapshot every 24 hours and removes local snapshots older than 30 days. Inspect it with `docker compose -f compose.vps.yaml logs backup` and verify files in the `hq_backups` volume.
- Copy encrypted backups off-host on a separate schedule and retain multiple generations. A backup stored only on the same VPS is not disaster recovery.
- The backup worker shares the application data volume so SQLite can initialise safely and execute `VACUUM INTO`; keep it on the same application release as the main service.
- Test restoration to a separate staging host before relying on a backup.
- Keep the data and backup volumes persistent when updating the image.
- Apply OS and Docker security updates promptly.
- Review authentication, access permissions, audit events and failed-login activity regularly.

## Production gates still required

- Complete the PostgreSQL application-service migration and verify data parity against a production-like dataset before multi-instance hosting.
- Add and test automated off-host backup retention and restore procedures.
- Run external security review, TLS scan, dependency audit and authenticated end-to-end tests.
- Validate every frontend route and form against the running API at desktop, tablet and mobile widths.
- Certify broker-specific account snapshots, order/deal history, daily P&L, position reconciliation and reconnect recovery in demo environments.
- Obtain explicit approval before production database cutover or enabling any live broker transmission.

GitHub Pages remains a static design preview only; it is not the authenticated, always-on HQ application host.
