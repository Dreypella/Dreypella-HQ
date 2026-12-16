# Dreypella Private Network gateway operations

## Connectivity model

DPN is an encrypted company access network, not a mechanism for bypassing an ISP or mobile carrier's billing or access controls.

DPN can use internet uplinks that the gateway is lawfully permitted to use, including:
- Public Wi-Fi where the venue's terms permit the intended use.
- Community networks that explicitly allow DPN gateway traffic.
- University, workplace or partner Wi-Fi with the network owner's permission.
- Employee-provided mobile or fixed broadband connections.
- Company-funded broadband or mobile connections.
- Carrier-sponsored or zero-rated service only after a verified carrier programme is active.

A public Wi-Fi connection can be free to the user without a carrier sponsorship agreement. Captive portals must be completed normally, and their terms must permit gateway/VPN traffic. Do not evade authentication, quotas, billing, hotspot limits, or access restrictions. DPN cannot make a paid mobile connection free.

## PostgreSQL records

Migration `0023_dpn_gateway_operations.sql` adds:
- Dedicated WireGuard interface, listen port, server public key and tunnel network metadata on each gateway.
- A unique host tunnel address for each approved device.
- Gateway uplink inventory with source type, cost class, permission/terms evidence, health and priority.
- Immutable gateway reconciliation events.

Never store a WireGuard private key, Wi-Fi password, SIM credential, captive-portal credential or carrier secret in these tables. The device creates and retains its own private key. The gateway private key stays on the gateway host.

An uplink may be marked `authorized` only after its terms are accepted. Institution and employee-provided Wi-Fi also require recorded owner permission. The schema records eligibility; it does not log in to hotspots or bypass captive portals.

## Gateway agent

The opt-in Compose profile runs the PostgreSQL-backed peer reconciler. It manages peers only on a dedicated WireGuard interface already configured on the host. It adds approved devices, removes revoked/blocked devices, leaves unrelated WireGuard peers untouched, updates gateway heartbeat state and writes immutable change events.

Prerequisites:
1. An always-on Linux gateway with WireGuard installed and a dedicated interface configured and tested by an administrator.
2. A registered, non-retired `dpn_gateways` row with `wireguard_interface` set.
3. A valid server endpoint and key configured on the gateway and matching public metadata in PostgreSQL.
4. Each approved device has a unique public key, its `sha256:<hex>` fingerprint, a single-host tunnel address (`/32` IPv4 or `/128` IPv6) inside the gateway's configured tunnel network, and at least one unrevoked grant to an active access policy.
5. Device approval and policy grants are made by an authorized human administrator.

Set `DPN_GATEWAY_CODE` in the private deployment environment, then run:

```sh
docker compose -f compose.vps.yaml --profile dpn up -d --build dpn-gateway
docker compose -f compose.vps.yaml logs -f dpn-gateway
```

The agent uses host networking and only the `NET_ADMIN` capability to manage the pre-existing interface. It does not create a tunnel interface, change default routes, configure NAT, perform DNS forwarding, or store private keys. Do not enable the profile until the gateway host and dedicated interface have been reviewed.

## Free Wi-Fi and failover

Free public/community/institution Wi-Fi is a lawful uplink option when the owner permits it. DPN's inventory can record and classify these uplinks. The current gateway agent probes authorized uplinks and records healthy, degraded, offline and captive-portal-required states. It does not yet perform automatic multi-WAN route failover or captive-portal login; those require a separate, tested host network policy controller and explicit authorization for each uplink. Do not advertise automatic failover until those tests pass.

A single free hotspot does not provide nationwide coverage or 24/7 availability. Coverage depends on actual hotspot locations, power, upstream internet, congestion, terms and availability. For reliable remote access, combine multiple authorized uplinks and retain an approved fallback.

## Carrier-sponsored data

A carrier-sponsored or zero-rated mobile programme requires a written agreement and carrier-side tariff/network configuration. Record it as `active` only after the agreement reference and independent verification timestamp are present. Until then, present it as research or negotiation, never as a live benefit.

## Current scope boundary

The peer reconciler is an operational gateway component, not full DPN production certification. The PostgreSQL API and HQ interface now support gateway registration, employee device enrollment, human approval/revocation, policy creation/activation, lawful uplink registration and device/uplink inventory. Still required: client configuration provisioning UX, actual host installation, firewall/NAT/DNS configuration, automated multi-WAN route failover, remote alerting, security review, recovery drills and coverage measurements. The new API/UI path must pass the authenticated PostgreSQL E2E workflow before it is considered certified.
