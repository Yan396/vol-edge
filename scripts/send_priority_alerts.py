"""Deliver verified Grade A buys and new sell-volatility episodes from a cloud scan."""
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
    premiums = []
    for leg in (calls.loc[strike], puts.loc[strike]):
        bid, ask = float(leg["bid"]), float(leg["ask"])
        if not (math.isfinite(ask) and math.isfinite(bid) and 0 < bid <= ask):
            return None
        premiums.append(bid if row["signal"] == "SELL_VOL" else ask)
    return float(strike), sum(premiums)


def deliver(scan, sent, webhook, member, quote=verified_straddle, post=requests.post):
    today = datetime.now(ZoneInfo("America/New_York")).date().isoformat()
    pending = {}
    exits = []
    for row in scan["signals"]:
        ticker = row["ticker"]
        signal = row.get("signal")
        if signal not in {"SELL_VOL", "BUY_VOL", "NEUTRAL"}:
            continue
        if not all(isinstance(row.get(k), (float, int)) and math.isfinite(row[k])
                   and row[k] > 0 for k in ("price", "atm_iv")):
            continue
        seen = f"sell-seen|{ticker}"
        active = f"sell-active|{ticker}"
        if seen not in sent:
            # Establish a baseline on rollout or after the first observation of a new ticker.
            sent.add(seen)
            if signal == "SELL_VOL":
                sent.add(active)
        if signal != "SELL_VOL" and active in sent:
            sent.remove(active)
            exits.append(ticker)
        expiry = str(row.get("expiry") or "").replace("/", "-")
        if expiry <= today:
            continue
        if signal == "SELL_VOL":
            key = active
        elif signal == "BUY_VOL" and str(row.get("iv_grade", "")).startswith("A"):
            key = f"{ticker}|{expiry}"
        else:
            continue
        if key in sent or key in pending:
            continue
        try:
            price = quote(row)
        except Exception as exc:
            print(f"Quote unavailable for {ticker}|{expiry}: {type(exc).__name__}")
            continue
        if price is None:
            continue
        strike, premium = price
        estimate = row.get("straddle_cost_dollar") or 0
        if not 0.5 * premium <= estimate <= 2 * premium:
            continue
        if signal == "SELL_VOL":
            label = "SELL_VOL 新进入"
            side = "买一合计（可收权利金参考）"
        else:
            label = "Grade A + BUY_VOL"
            side = "卖一合计（买入成本参考）"
        pending[key] = (f"{label} ｜ {ticker} ｜ {expiry} ｜ {strike:g} 跨式\n"
                        f"Call + Put {side} ${premium:.2f}/股 · 约 ${premium*100:,.0f}/组")
    for ticker in exits:
        print(f"SELL_VOL exit: {ticker}")
    if not pending:
        return 0
    header = "💎 Vol Edge 重点提醒"
    if member:
        if member == "all" or not all(c.isalnum() or c in "_-" for c in member):
            raise ValueError("Expected an individual Feishu member ID")
        header += f' <at user_id="{member}">Yuehan</at>'
    print(f"Individual mention configured: {bool(member)}")
    lines = [header, *pending.values()]
    if not scan.get("market_open"):
        lines.append("盘后快照 · 待开盘核价")
    response = post(webhook, json={"msg_type": "text", "content": {"text": "\n".join(lines)}}, timeout=12)
    response.raise_for_status()
    result = response.json()
    if result.get("code", result.get("StatusCode")) != 0:
        raise RuntimeError("Feishu rejected the priority alert")
    sent.update(pending.keys())
    return len(pending)


def main():
    scan = json.loads(SNAPSHOT.read_text())
    sent = set(json.loads(LEDGER.read_text())) if LEDGER.exists() else set()
    before = sent.copy()
    webhook = os.environ["VOL_EDGE_FEISHU_WEBHOOK"]
    if not webhook:
        raise RuntimeError("Missing Vol Edge Feishu webhook")
    count = deliver(scan, sent, webhook, os.getenv("VOL_EDGE_FEISHU_MEMBER_ID", "").strip())
    if sent != before:
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        LEDGER.write_text(json.dumps(sorted(sent)))
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("changed=true", file=output)
    print(f"Priority entries delivered: {count}")


if __name__ == "__main__":
    main()
