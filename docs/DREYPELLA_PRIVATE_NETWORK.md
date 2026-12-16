# Dreypella Private Network (DPN)

## Product definition

Dreypella Private Network (DPN) is the secure private connectivity service for authorised Dreypella employees and approved devices working from different Nigerian cities. It is a company network-access layer, not a public VPN product and not a mobile network operator.

The accepted starting constraints are:
- ₦0 starting budget.
- Secure, stable access intended to be available 24/7.
- Multiple employees and devices, including remote staff in different Nigerian cities.
- Access to private Dreypella systems only for the employee's approved role.
- A future goal of sponsored or company-funded employee connectivity.

## Critical distinction: private access versus free mobile data

A VPN/private network encrypts and routes traffic; it does not make an employee's mobile data free. WireGuard, Tailscale or Headscale can provide private network connectivity, but the employee still needs an internet connection from a mobile carrier, ISP or Wi-Fi provider.

Actual zero-rated or sponsored data requires a participating mobile network operator/ISP, a commercial or sponsorship agreement, carrier-side policy/rating configuration, an approved traffic destination/service definition and operational support. No such agreement or carrier configuration is currently recorded as completed. DPN must never display "free data", "zero-rated" or "sponsored" as an active service until that evidence exists.

## Intended architecture

### 1. Identity and control plane

- HQ identity is the source of truth for employee status, department membership and approved access.
- Every device has a unique device identity and public key.
- New devices require authorised approval; no shared employee keys.
- Staff offboarding, account suspension or device revocation invalidates network access.
- Access policies are least-privilege and target specific private services, not the entire company network by default.
- Founder Authority remains read-only and cannot grant itself network access beyond the separately approved oversight policy.

### 2. Encrypted data plane

- Use WireGuard-compatible tunnels.
- Prefer split tunnelling so only approved Dreypella private ranges/services traverse DPN; ordinary internet traffic remains on the employee's normal connection unless a separate policy is approved.
- Never route employee internet traffic through an unapproved public exit gateway.
- Use private DNS for internal services and prevent DNS leakage for private names.
- Keep gateways patched, monitored and protected by firewall rules.
- Do not expose private databases or administrative ports directly to the internet.

### 3. Gateway and availability

- A central gateway/control plane manages peer registration and access policy.
- A 24/7 availability target requires an always-on gateway, persistent storage, reliable upstream internet, power, monitoring and recovery.
- Multi-WAN failover is supported only when the deployment has independent upstream links and the failover path is tested.
- A zero-budget design can be prototyped with a self-hosted control plane and existing devices, but cannot honestly guarantee 24/7 availability without funded, reliable infrastructure.
- Do not use a transient free preview host as the DPN gateway or store network keys in a public frontend.

### 4. Data-free/sponsored connectivity programme

The longer-term data-free programme is a partnership workstream separate from VPN implementation:
1. Define eligible employee groups, devices, services and traffic.
2. Prepare a carrier/ISP technical brief and traffic-flow diagram.
3. Approach Nigerian mobile network operators and ISPs for enterprise, sponsored-data or zero-rating options.
4. Agree commercial terms, service limits, support, privacy, security, abuse handling and termination rights.
5. Obtain written approval and carrier-side configuration.
6. Test on each participating carrier and tariff plan.
7. Display availability only for verified carriers, destinations and eligible users.

Until steps 4–6 are complete, the product must say "Private network access; normal data charges may apply" rather than promising free data.

## HQ integration requirements

DPN should eventually have an authenticated Network Administration workspace with:
- Employee and device inventory.
- Pending device approvals.
- Active/revoked device status.
- Public-key fingerprint and rotation date (never display private keys).
- Assigned private routes and service access.
- Last-seen/heartbeat and gateway health.
- Connection and policy audit events.
- Emergency device revocation.
- Carrier sponsorship status by operator and region.
- Incident and maintenance notices.

Secrets and private keys must be generated and stored on trusted server/gateway infrastructure. Never put WireGuard private keys, pre-shared keys, API tokens or gateway credentials in the browser, logs or Git repository.

## Implementation stages

### Stage A — design and local prototype
- Document private address plan, DNS, service inventory and threat model.
- Select WireGuard-compatible implementation after reviewing deployment requirements and terms.
- Build a local proof of concept using test devices and synthetic identities.
- Demonstrate device enrolment, policy enforcement, revocation and reconnect.

### Stage B — HQ control-plane integration
- Add PostgreSQL-backed device, gateway, route, access-policy and audit records.
- Add authenticated APIs and permission-scoped admin UI.
- Connect employee lifecycle events to device suspension/revocation.
- Add gateway heartbeat, alerts and configuration rotation.

### Stage C — controlled pilot
- Pilot with explicitly authorised staff/devices.
- Test remote access across separate Nigerian networks.
- Test outage, key rotation, lost device, account suspension and gateway restore.
- Do not claim 24/7 service before a measured operational period.

### Stage D — sponsored data programme
- Secure written carrier/ISP partnership and approved zero-rating/sponsorship configuration.
- Validate real tariff behaviour with participating SIMs and devices.
- Publish eligible carriers, regions, services, limits and support terms only after independent testing.

## Security and acceptance gates

- Private key material is never stored in plaintext application records.
- All device enrolment and revocation actions are authenticated, authorised and audited.
- A revoked device loses access promptly, including after gateway restart.
- Private routes cannot reach unrelated employee devices or infrastructure.
- DNS and firewall rules are tested for leakage and unintended exposure.
- Gateway configuration can be rebuilt from protected source-of-truth records.
- Backup/restore and gateway failover are tested.
- Network status and zero-rating status are reported separately.
- No claim of free mobile data, nationwide coverage or 24/7 availability without measured evidence and carrier/infrastructure support.
