# Dreypella HQ MetaTrader 5 read-only bridge

This agent connects a dedicated Windows host to a local MetaTrader 5 terminal. It supports Headway, Assex Markets and other eligible MT5 brokers through the exact terminal server name selected in the account connection. The agent is deliberately read-only: it can verify account identity, read positions and pending orders, inspect instrument conditions, and retrieve the current UTC day's deal history. It does not place, amend, cancel or close trades.

## Requirements

- Windows VPS or workstation with the broker's official MetaTrader 5 terminal installed.
- A broker demo account for initial verification and testing.
- Python 3.10 or later.
- A private network or TLS reverse proxy between the HQ server and this agent.
- The broker's exact MT5 server name shown in the terminal.

## Install on the Windows terminal host

1. Create a dedicated Windows user for the trading terminal and bridge.
2. Install MetaTrader 5 from the broker's official client download.
3. Log in to the broker's **demo** account in the terminal.
4. Install the Python dependencies:

   `py -m venv .venv`

   `.venv\\Scripts\\activate`

   `py -m pip install -r requirements.txt`

5. Copy `.env.example` to a local environment file. Set the account login, terminal password, exact server name, terminal executable path, and a randomly generated bridge secret of at least 32 characters.
6. Keep the agent bound to `127.0.0.1` unless it is placed behind a properly secured private TLS reverse proxy. Do not expose port 8788 directly to the public internet.
7. Start the terminal agent:

   `py mt5-readonly-agent.py`

The process verifies that the connected terminal login and server match the configured values before it starts accepting requests.

## Configure Dreypella HQ

Set the bridge configuration server-side in the HQ deployment. For one terminal, use `DREYPELLA_MT5_BRIDGE_URL` and `DREYPELLA_MT5_BRIDGE_SECRET`. For multiple broker accounts, use `DREYPELLA_MT5_BRIDGE_REGISTRY_JSON`, keyed by provider, exact terminal server and numeric login. Example:

```json
{
  "headway|Headway-Demo|12345678": { "url": "https://headway-demo-bridge.internal", "secret": "a-random-secret-of-at-least-32-characters" },
  "assex_markets|Assex-Demo|87654321": { "url": "https://assex-demo-bridge.internal", "secret": "a-different-random-secret-of-at-least-32-characters" },
  "mt5_bridge|OtherBroker-Demo|11223344": { "url": "https://other-demo-bridge.internal", "secret": "another-random-secret-of-at-least-32-characters" }
}
```

Each registry entry points to a separate, dedicated terminal agent and uses that agent's matching `DREYPELLA_BRIDGE_SECRET`. Keep registry values in deployment secrets, never in source control.

Add a Headway or Assex Markets broker connection in HQ using the numeric MT5 login and exact broker server name. The broker password stays on the Windows terminal host and is never submitted to HQ. The HQ server signs read-only bridge requests with HMAC-SHA256 and a short timestamp window.

Each provider connection must match the terminal login, server and account environment. A demo/contest account cannot be registered as live, and a live account cannot be registered as paper.

## Read-only API

- `GET /v1/health`
- `GET /v1/account`
- `GET /v1/positions`
- `GET /v1/orders`
- `GET /v1/instruments/{symbol}`
- `GET /v1/history/deals?from={utc_iso}&to={utc_iso}`

Every request must include `X-Dreypella-Timestamp` and `X-Dreypella-Signature`. The signature covers the timestamp, HTTP method, exact request path including query string, and SHA-256 body hash. Unsigned or stale requests are rejected.

## Safety limitations

- The agent has no order-transmission endpoint. POST requests return `405 READ_ONLY_BRIDGE`.
- No broker password or terminal password is stored in Dreypella HQ.
- Keep the terminal on a demo account until the complete account, instrument, daily-deal, margin and position reconciliation workflow has passed.
- A successful bridge health check is not broker execution certification.
- Headway and Assex order submission remains blocked in HQ until broker-specific demo execution, ticket correlation, partial fills, cancellation, reconnect recovery and risk controls are independently tested.
- Assex automation remains disabled pending jurisdictional and regulatory due diligence and confirmation that automated trading is permitted for the account.
