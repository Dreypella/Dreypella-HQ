# Dreypella HQ multi-broker integration

## Integration principle

Dreypella HQ is a multi-broker trading platform. Alpaca and OANDA are the first adapters, not the complete broker scope. All providers must implement the same normalized account, instrument, order, position, fill, transaction-history and reconciliation contracts. Provider-specific data must remain available as audited raw evidence; normalization must never silently discard fees, financing, commissions, currency or broker status.

## Provider coverage

| Provider | Integration route | Current implementation state | Required next work |
| --- | --- | --- | --- |
| Alpaca | Native REST API | Existing adapter; daily P&L evidence incomplete | Complete activity/portfolio-history reconciliation and instrument metadata |
| OANDA | v20 REST API | Existing adapter; daily transaction reconciliation incomplete | Reconcile transactions, financing, commissions and realized P&L with cursor-safe history |
| Exness | Exness Trader API | Signing primitive added; account adapter not yet certified | Access-point discovery, account snapshot, configuration/instruments, history/deals, async operation/event correlation, paper E2E |
| Exness MT4/MT5 accounts | Secured terminal bridge where permitted | Not connected | Verify the exact account/platform eligibility and deploy an isolated terminal bridge |
| Headway | MT4/MT5 terminal bridge | Catalogued; bridge required | Confirm server/account access, broker terms, terminal API contract and demo account E2E |
| Assex Markets | MT5 terminal bridge | Catalogued; bridge and due diligence required | Confirm entity/jurisdiction, retail automation permission, MT5 server details and demo account E2E |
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
