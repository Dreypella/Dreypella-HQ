# Dreypella HQ multi-broker integration

## Integration principle

Dreypella HQ is a multi-broker trading platform. Alpaca and OANDA are the first adapters, not the complete broker scope. All providers must implement the same normalized account, instrument, order, position, fill, transaction-history and reconciliation contracts. Provider-specific data must remain available as audited raw evidence; normalization must never silently discard fees, financing, commissions, currency or broker status.

## Provider coverage

| Provider | Integration route | Current implementation state | Required next work |
| --- | --- | --- | --- |
| Alpaca | Native REST API | Existing adapter; daily P&L evidence incomplete | Complete activity/portfolio-history reconciliation and instrument metadata |
| OANDA | v20 REST API | Existing adapter; daily transaction reconciliation incomplete | Reconcile transactions, financing, commissions and realized P&L with cursor-safe history |
| Exness | Exness Trader API | Signed access-point discovery, read-only account/instrument adapter and daily deal-history reconciliation implemented | Validate with an eligible demo account; complete transaction-event/operation recovery, margin evidence and demo E2E |
| Exness MT4/MT5 accounts | Secured terminal bridge where permitted | Not connected | Verify the exact account/platform eligibility and deploy an isolated terminal bridge |
| Headway | Dedicated Windows MT5 terminal bridge | Read-only HMAC-authenticated agent and HQ adapter implemented | Install agent on a broker terminal host; configure private HTTPS bridge; complete demo E2E and order/ticket recovery |
| Assex Markets | Dedicated Windows MT5 terminal bridge | Read-only HMAC-authenticated agent and HQ adapter implemented; automated execution disabled | Install agent only after due diligence; confirm account jurisdiction and automation permission; complete demo E2E |
| Other MT5 brokers | Generic MT5 terminal bridge | Provider-neutral read-only HMAC-authenticated agent and HQ adapter implemented | Confirm broker terms permit automation; install a dedicated terminal agent and certify the demo account before any order transmission |
| Other brokers | Provider adapter or approved MT4/MT5 bridge | Extension point | Provider due diligence, capability declaration, tests and certification |

## Exness signing

The Exness Trader API requires Ed25519 request signing. Every request signs the exact HTTP method, path including its exact query string, body hash, timestamp, API key, signature version and idempotency key. GET requests must carry an empty idempotency-key header; mutating requests need a stable 5-128 character key. A mutating ACK is not proof of a completed trade: final operation status and transaction events must be reconciled.

The signing helper in `server/services/trading-exness-signing.js` creates these headers. It does not discover account access points, verify account eligibility, fetch trading state, or submit orders. Those capabilities must not be inferred from the presence of the helper.

## MT4/MT5 bridge security

Headway and Assex Markets currently document MetaTrader platform access, not a public retail REST trading API. Their adapter must therefore use a separately deployed, authenticated terminal bridge only after the broker's account agreement permits automation. The bridge must:
- run outside the public web process, on a dedicated least-privilege host;
- use outbound authenticated connections or mutually authenticated TLS;
- expose read-only account/position/history operations separately from order submission;
- enforce account ID, broker server, demo/live environment and instrument allowlists;
- persist broker ticket/deal IDs and deduplicate updates;
- report heartbeat, terminal build, connection state and last successful reconciliation;
- reject any request when the terminal account/server does not match the registered connection;
- keep withdrawal, transfer and account-management permissions unavailable;
- require a separate Founder Authority approval before any live transmission.

No browser should receive broker credentials, terminal passwords, API private keys or bridge secrets.


## Broker-specific deployment and due diligence

- **Headway:** its support documentation lists separate MT5 demo and real servers. The current HQ bridge is MT5-only; the generic MT4 bridge remains planned. Use the exact server displayed by the user's Headway terminal rather than assuming a server hostname.
- **Assex Markets:** its own Terms page identifies AssexMarkets Global Limited and publishes St Lucia and Mwali registration/licence claims; its MT5 page advertises MT5 and CFD instruments. These are broker-published statements, not independent confirmation of regulatory authorisation or the entity that will contract with a particular Nigerian customer. The HQ catalogue therefore keeps Assex automated execution disabled pending independent regulator-register checks, confirmation of the contracting entity and written confirmation that automation is permitted for the customer's jurisdiction/account.
- Sources to verify at deployment: [Headway MT5 server support](https://help.headway-online.care/hc/en-us/articles/11876815463837-Can-t-find-the-Broker-or-Server-on-Meta-Trader), [Assex Markets terms](https://www.assexmarkets.com/terms-and-conditions), and [Assex MT5 platform](https://www.assexmarkets.com/metatrader5).

## Implemented adapter foundations

- `server/services/trading-exness-client.js` performs signed DNS-gateway Access Point discovery, caches the account Access Point, and exposes account, snapshot, instrument-list and instrument-condition reads. Exness verification checks the exact account ID and requires the broker's `is_demo` flag to agree with the configured paper/live environment.
- Exness-generated private keys are 128 hexadecimal characters (64 bytes: Ed25519 seed plus public key); user-generated OpenSSL keys may be PKCS#8 PEM. The HQ signing helper accepts both formats and verifies that the public-key suffix matches the private seed. See [Exness key setup and formats](https://www.exness-api.com/documentation/create-api-key).
- Exness daily P&L first reads account-specific API limits, checks the configured history age/range, then reads the UTC day's complete deals history with opaque cursor pagination. It separates closed-deal realized P&L, commissions/admin fees and swap fees; balance movements and Exness Dollar adjustments are excluded from trading P&L. Unknown deal types, duplicate IDs, missing cursors, invalid timestamps or currency mismatches keep the evidence incomplete.
- `bridge/mt5-readonly-agent.py` is a Windows-side MetaTrader 5 terminal agent. It exposes account, positions, orders, instrument conditions and current-day deal history over HMAC-authenticated read-only requests. It has no order placement or account-management method.
- `server/services/trading-exness-event-stream.js` opens the signed Exness WebSocket event endpoint for verified demo accounts, subscribes to `transactions`, `account_state` and `instruments`, stores idempotent event payloads in the broker event audit tables, and tracks stream health. Run it with `npm run events:exness` beside the API process using the same SQLite data directory. Restart the worker after adding a new verified demo account. It does not submit orders or start live-account streams.
- `server/services/trading-metatrader-bridge.js` signs exact bridge request paths and refuses non-GET methods. Headway and Assex HQ adapters currently use this read-only contract.

The Exness API distinguishes demo accounts through `is_demo`, and its account details include currency and independent trading/account status fields. Its current trading snapshot includes open positions and account state, while daily deal history includes balance operations, swap fees, admin fees, dividends and commissions. These provider-specific records must be reconciled rather than inferred from equity change.

## Shared certification gates

A broker is not marked `available` merely because its name appears in the catalog. Certification requires:
1. Official integration route and account eligibility documented.
2. Encrypted credential storage and least-privilege scopes.
3. Read-only account verification and instrument metadata.
4. Complete day-boundary-aware daily P&L evidence, including realized P&L, commissions, fees, swaps/financing, deposits, withdrawals, dividends and other balance-affecting events as applicable.
5. Position, order, deal/fill and margin reconciliation against broker evidence.
6. Stable idempotency, duplicate delivery handling, pagination and rate-limit recovery.
7. Demo/paper end-to-end tests for create, amend, cancel, partial fill, close and reconnect recovery.
8. Independent risk-engine tests and emergency-stop verification.
9. Explicit separation of paper and live credentials, environments and permissions.

Until every applicable gate passes, the provider remains planned or bridge-required, execution stays blocked, and no live order is sent.
