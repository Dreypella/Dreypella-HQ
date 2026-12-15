#!/usr/bin/env python3
"""Read-only MetaTrader 5 bridge agent for Dreypella HQ.

Run on a dedicated Windows host with the broker's MT5 terminal installed.
The agent never submits, modifies, or closes orders.
"""
import hashlib
import hmac
import json
import os
import secrets
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import MetaTrader5 as mt5

HOST = os.environ.get("DREYPELLA_BRIDGE_HOST", "127.0.0.1")
PORT = int(os.environ.get("DREYPELLA_BRIDGE_PORT", "8788"))
SECRET = os.environ.get("DREYPELLA_BRIDGE_SECRET", "")
MT5_PATH = os.environ.get("MT5_PATH")
MT5_LOGIN = int(os.environ.get("MT5_LOGIN", "0"))
MT5_PASSWORD = os.environ.get("MT5_PASSWORD", "")
MT5_SERVER = os.environ.get("MT5_SERVER", "")
MAX_CLOCK_SKEW_SECONDS = 30

if len(SECRET) < 32:
    raise SystemExit("DREYPELLA_BRIDGE_SECRET must contain at least 32 characters.")
if not MT5_LOGIN or not MT5_PASSWORD or not MT5_SERVER:
    raise SystemExit("MT5_LOGIN, MT5_PASSWORD and MT5_SERVER are required.")

def mt5_value(value):
    if hasattr(value, "_asdict"):
        return {key: mt5_value(item) for key, item in value._asdict().items()}
    if isinstance(value, (tuple, list)):
        return [mt5_value(item) for item in value]
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)

def require_mt5():
    if not mt5.terminal_info() or not mt5.account_info():
        raise RuntimeError("MetaTrader terminal is disconnected or account is unavailable.")

def symbol_metadata(symbol):
    info = mt5.symbol_info(symbol)
    if info is None:
        raise ValueError("Unknown MT5 instrument.")
    return {
        "symbol": info.name,
        "path": info.path,
        "description": info.description,
        "currency_base": info.currency_base,
        "currency_profit": info.currency_profit,
        "digits": info.digits,
        "point": info.point,
        "volume_min": info.volume_min,
        "volume_max": info.volume_max,
        "volume_step": info.volume_step,
        "trade_mode": info.trade_mode,
        "trade_exemode": info.trade_exemode,
        "order_mode": info.order_mode,
    }

def market_for_path(value):
    path = str(value or "").lower()
    if "metal" in path or "gold" in path or "silver" in path:
        return "metals"
    if "forex" in path or "currency" in path:
        return "forex"
    if "crypto" in path:
        return "crypto"
    if "index" in path:
        return "indices"
    if "stock" in path or "share" in path:
        return "stocks"
    return "unknown"

class Handler(BaseHTTPRequestHandler):
    server_version = "DreypellaMT5Bridge/1.0"

    def log_message(self, fmt, *args):
        print(json.dumps({"event": "http", "message": fmt % args}))

    def send_json(self, status, payload):
        data = json.dumps(payload, separators=(",", ":"), allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def authenticated(self, body):
        timestamp = self.headers.get("X-Dreypella-Timestamp", "")
        signature = self.headers.get("X-Dreypella-Signature", "")
        try:
            sent_at = int(timestamp)
        except ValueError:
            return False
        if abs(int(time.time()) - sent_at) > MAX_CLOCK_SKEW_SECONDS:
            return False
        body_hash = hashlib.sha256(body).hexdigest()
        canonical = "\n".join([timestamp, self.command, self.path, body_hash]).encode("utf-8")
        expected = hmac.new(SECRET.encode("utf-8"), canonical, hashlib.sha256).hexdigest()
        return secrets.compare_digest(signature, expected)

    def do_GET(self):
        body = b""
        if not self.authenticated(body):
            self.send_json(401, {"error": "UNAUTHORIZED"})
            return
        try:
            require_mt5()
            path = urlparse(self.path).path
            account = mt5.account_info()
            if path == "/v1/health":
                self.send_json(200, {"status": "connected", "login": str(account.login), "server": account.server})
            elif path == "/v1/account":
                self.send_json(200, {
                    "login": str(account.login), "server": account.server,
                    "currency": account.currency, "balance": account.balance,
                    "equity": account.equity, "margin": account.margin,
                    "margin_free": account.margin_free, "profit": account.profit, "credit": account.credit,
                    "leverage": account.leverage, "trade_mode": account.trade_mode,
                    "company": account.company, "name": account.name,
                })
            elif path == "/v1/positions":
                rows = mt5.positions_get()
                if rows is None:
                    raise RuntimeError("MT5 positions_get failed: " + str(mt5.last_error()))
                result = []
                for row in rows:
                    meta = symbol_metadata(row.symbol)
                    result.append({
                        "ticket": str(row.ticket), "symbol": row.symbol,
                        "market": market_for_path(meta["path"]),
                        "side": "long" if row.type == mt5.POSITION_TYPE_BUY else "short",
                        "volume": row.volume, "price_open": row.price_open,
                        "price_current": row.price_current, "profit": row.profit,
                        "swap": row.swap, "commission": getattr(row, "commission", 0.0),
                        "time_update": row.time_update,
                    })
                self.send_json(200, {"positions": result})
            elif path == "/v1/orders":
                rows = mt5.orders_get()
                if rows is None:
                    raise RuntimeError("MT5 orders_get failed: " + str(mt5.last_error()))
                self.send_json(200, {"orders": [mt5_value(row) for row in rows]})
            elif path == "/v1/history/deals":
                query = parse_qs(urlparse(self.path).query)
                if "from" not in query or "to" not in query:
                    self.send_json(400, {"error": "DATE_RANGE_REQUIRED"})
                    return
                start = datetime.fromisoformat(query["from"][0].replace("Z", "+00:00")).astimezone(timezone.utc)
                end = datetime.fromisoformat(query["to"][0].replace("Z", "+00:00")).astimezone(timezone.utc)
                if end <= start or (end - start).total_seconds() > 86400:
                    self.send_json(400, {"error": "INVALID_DATE_RANGE"})
                    return
                rows = mt5.history_deals_get(start, end)
                if rows is None:
                    raise RuntimeError("MT5 history_deals_get failed: " + str(mt5.last_error()))
                if len(rows) > 100000:
                    self.send_json(200, {"complete": False, "deals": []})
                    return
                type_names = {
                    getattr(mt5, name): label for name, label in [
                        ("DEAL_TYPE_BUY", "buy"), ("DEAL_TYPE_SELL", "sell"),
                        ("DEAL_TYPE_BALANCE", "balance"), ("DEAL_TYPE_CREDIT", "credit"),
                        ("DEAL_TYPE_CHARGE", "charge"), ("DEAL_TYPE_CORRECTION", "correction"),
                        ("DEAL_TYPE_BONUS", "bonus"), ("DEAL_TYPE_COMMISSION", "commission"),
                        ("DEAL_TYPE_COMMISSION_DAILY", "commission_daily"),
                        ("DEAL_TYPE_COMMISSION_MONTHLY", "commission_monthly"),
                        ("DEAL_TYPE_COMMISSION_AGENT_DAILY", "commission_agent_daily"),
                        ("DEAL_TYPE_COMMISSION_AGENT_MONTHLY", "commission_agent_monthly"),
                        ("DEAL_TYPE_INTEREST", "interest"), ("DEAL_TYPE_BUY_CANCELED", "buy_canceled"),
                        ("DEAL_TYPE_SELL_CANCELED", "sell_canceled"), ("DEAL_TYPE_DIVIDEND", "dividend"),
                        ("DEAL_TYPE_DIVIDEND_FRANKED", "dividend_franked"), ("DEAL_TYPE_TAX", "tax"),
                    ] if hasattr(mt5, name)
                }
                entry_names = {
                    getattr(mt5, name): label for name, label in [
                        ("DEAL_ENTRY_IN", "in"), ("DEAL_ENTRY_OUT", "out"),
                        ("DEAL_ENTRY_INOUT", "inout"), ("DEAL_ENTRY_OUT_BY", "out_by"),
                    ] if hasattr(mt5, name)
                }
                deals = []
                for row in rows:
                    deals.append({
                        "ticket": str(row.ticket),
                        "time": datetime.fromtimestamp(row.time, timezone.utc).isoformat(),
                        "type": type_names.get(row.type, "unknown"),
                        "entry": entry_names.get(row.entry, "unknown"),
                        "symbol": row.symbol,
                        "volume": row.volume,
                        "price": row.price,
                        "profit": row.profit,
                        "commission": row.commission,
                        "swap": row.swap,
                        "fee": getattr(row, "fee", 0.0),
                    })
                self.send_json(200, {"complete": True, "deals": deals})
            elif path.startswith("/v1/instruments/"):
                symbol = path.split("/", 3)[-1]
                self.send_json(200, symbol_metadata(symbol))
            else:
                self.send_json(404, {"error": "NOT_FOUND"})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception as exc:
            self.send_json(503, {"error": str(exc)})

    def do_POST(self):
        # The bridge deliberately exposes no trading or account-management POST operations.
        self.send_json(405, {"error": "READ_ONLY_BRIDGE"})

def main():
    kwargs = {"login": MT5_LOGIN, "password": MT5_PASSWORD, "server": MT5_SERVER}
    if MT5_PATH:
        kwargs["path"] = MT5_PATH
    if not mt5.initialize(**kwargs):
        raise SystemExit("MetaTrader5.initialize failed: " + str(mt5.last_error()))
    account = mt5.account_info()
    if not account or int(account.login) != MT5_LOGIN or account.server != MT5_SERVER:
        mt5.shutdown()
        raise SystemExit("Connected terminal account does not match configured login/server.")
    print(json.dumps({"event": "bridge_started", "login": str(account.login), "server": account.server, "host": HOST, "port": PORT}))
    try:
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
    finally:
        mt5.shutdown()

if __name__ == "__main__":
    main()
