"""Deliver actionable Grade A buy-volatility alerts from a completed cloud scan."""
import json
import math
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
import yfinance as yf

SNAPSHOT = Path("frontend/public/data/cache.json")
LEDGER = Path(".vol-edge-alerts/sent.json")


def verified_straddle(row):
    chain = yf.Ticker(row["ticker"]).option_chain(row["expiry"].replace("/", "-"))
    calls = chain.calls.set_index("strike")
    puts = chain.puts.set_index("strike")
    strikes = calls.index.intersection(puts.index)
    if strikes.empty:
        return None
    strike = min(strikes, key=lambda k: abs(k - row["price"]))
    asks = []
    for leg in (calls.loc[strike], puts.loc[strike]):
        bid, ask = float(leg["bid"]), float(leg["ask"])
        if not (math.isfinite(ask) and 0 < bid <= ask):
            return None
        asks.append(ask)
    return float(strike), sum(asks)


def deliver(scan, sent, webhook, member, quote=verified_straddle, post=requests.post):
    today = datetime.now(ZoneInfo("America/New_York")).date().isoformat()
    pending = {}
    for row in scan["signals"]:
        if row.get("signal") != "BUY_VOL" or not str(row.get("iv_grade", "")).startswith("A"):
            continue
        expiry = str(row.get("expiry") or "").replace("/", "-")
        key = f"{row['ticker']}|{expiry}"
        if expiry <= today or key in sent or key in pending:
            continue
        if not (row.get("price", 0) > 0 and row.get("atm_iv", 0) > 0):
            continue
        try:
            price = quote(row)
        except Exception as exc:
            print(f"Quote unavailable for {key}: {type(exc).__name__}")
            continue
        if price is None:
            continue
        strike, ask = price
        estimate = row.get("straddle_cost_dollar") or 0
        # Discard gross inconsistencies between the scanner model and the option chain.
        if not 0.5 * ask <= estimate <= 2 * ask:
            continue
        pending[key] = (f"{row['ticker']} ｜ {expiry} ｜ {strike:g} 跨式\n"
                        f"Call + Put 卖价合计 ${ask:.2f}/股 · 约 ${ask*100:,.0f}/组")
    if not pending:
        return
    header = "💎 新机会 ｜ Grade A + BUY_VOL"
    if member:
        if member == "all" or not all(c.isalnum() or c in "_-" for c in member):
            raise ValueError("Expected an individual Feishu member ID")
        header += f' <at user_id="{member}">Yuehan</at>'
    lines = [header, *pending.values()]
    if not scan.get("market_open"):
        lines.append("盘后快照 · 待开盘核价")
    response = post(webhook, json={"msg_type": "text", "content": {"text": "\n".join(lines)}}, timeout=12)
    response.raise_for_status()
    result = response.json()
    if result.get("code", result.get("StatusCode")) != 0:
        raise RuntimeError("Feishu rejected the priority alert")
    sent.update(pending.keys())


def main():
    scan = json.loads(SNAPSHOT.read_text())
    sent = set(json.loads(LEDGER.read_text())) if LEDGER.exists() else set()
    before = sent.copy()
    webhook = os.environ["VOL_EDGE_FEISHU_WEBHOOK"]
    if not webhook:
        raise RuntimeError("Missing Vol Edge Feishu webhook")
    deliver(scan, sent, webhook, os.getenv("VOL_EDGE_FEISHU_MEMBER_ID", "").strip())
    if sent != before:
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        LEDGER.write_text(json.dumps(sorted(sent)))
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("changed=true", file=output)
    print(f"Priority entries delivered: {len(sent - before)}")


if __name__ == "__main__":
    main()
