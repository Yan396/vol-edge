"""Deliver verified Grade A buys and new sell-volatility episodes from a cloud scan."""
import json
import math
import os
import sys
from datetime import datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo


SNAPSHOT = Path("frontend/public/data/cache.json")
LEDGER = Path(".vol-edge-alerts/sent.json")


def verified_straddle(row, strike=None):
    import yfinance as yf

    chain = yf.Ticker(row["ticker"]).option_chain(row["expiry"].replace("/", "-"))
    calls = chain.calls.set_index("strike")
    puts = chain.puts.set_index("strike")
    strikes = calls.index.intersection(puts.index)
    if strikes.empty:
        return None
    if strike is None:
        strike = min(strikes, key=lambda k: abs(k - row["price"]))
    elif strike not in strikes:
        return None
    premiums = []
    for leg in (calls.loc[strike], puts.loc[strike]):
        bid, ask = float(leg["bid"]), float(leg["ask"])
        if not (math.isfinite(ask) and math.isfinite(bid) and 0 <= bid <= ask and ask > 0
                and (bid > 0 or row["signal"] == "BUYBACK")):
            return None
        premiums.append(bid if row["signal"] == "SELL_VOL" else ask)
    return float(strike), sum(premiums)


def notify(lines, webhook, member, post=None):
    if post is None:
        import requests
        post = requests.post
    header = "💎 Vol Edge 重点提醒"
    if member:
        if member == "all" or not all(c.isalnum() or c in "_-" for c in member):
            raise ValueError("Expected an individual Feishu member ID")
        header += f' <at user_id="{member}">Yuehan</at>'
    response = post(webhook, json={"msg_type": "text", "content": {"text": "\n".join([header, *lines])}}, timeout=12)
    response.raise_for_status()
    result = response.json()
    if result.get("code", result.get("StatusCode")) != 0:
        raise RuntimeError("Feishu rejected the priority alert")


def buyback_message(pos, ask):
    credit = pos["credit"]
    return (f"考虑买回 ｜ {pos['ticker']} ｜ {pos['expiry']} ｜ {pos['strike']:g} 跨式\n"
            f"入场买一合计 ${credit:.2f}/股 · 当前双腿卖一合计 ${ask:.2f}/股\n"
            f"一组模拟毛利 ${100*(credit-ask):,.0f}（已收权利金的 {100*(credit-ask)/credit:.1f}%）"
            " · 未计费用，请在券商核价")


def deliver(scan, sent, webhook, member, quote=verified_straddle, post=None, positions=None, now=None):
    positions = {} if positions is None else positions
    now = now or datetime.now(ZoneInfo("America/New_York"))
    today = now.date().isoformat()
    regular = bool(scan.get("market_open")) and now.weekday() < 5 and time(9, 30) <= now.time() < time(16)
    buybacks = {}
    for key, pos in list(positions.items()):
        if pos["expiry"] < today:
            del positions[key]
            continue
        if not regular:
            continue
        try:
            current = quote(dict(pos, signal="BUYBACK"), pos["strike"])
        except Exception as exc:
            print(f"Buyback quote unavailable for {pos['ticker']}: {type(exc).__name__}")
            continue
        if current is not None:
            strike, ask = current
            if strike == pos["strike"] and 0 < round(ask * 100) <= round(pos["credit"] * 100) * 3 // 4:
                buybacks[key] = buyback_message(pos, ask)
    new_positions = {}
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
            if regular:
                # One observation per delivered entry, even if SELL resets before expiry.
                entry_id = f"{ticker}|{expiry}|{strike:g}|{scan.get('scanned_at') or now.isoformat()}"
                new_positions[entry_id] = dict(ticker=ticker, expiry=expiry, strike=strike, credit=round(premium, 2))
        else:
            label = "Grade A + BUY_VOL"
            side = "卖一合计（买入成本参考）"
        pending[key] = (f"{label} ｜ {ticker} ｜ {expiry} ｜ {strike:g} 跨式\n"
                        f"Call + Put {side} ${premium:.2f}/股 · 约 ${premium*100:,.0f}/组")
        if signal == "SELL_VOL":
            if regular:
                pending[key] += f"\n考虑买回参考：两腿卖一合计 ≤ ${(round(premium * 100) * 3 // 4)/100:.2f}/股"
            else:
                pending[key] += "\n盘后参考价，本条不跟踪买回"
    for ticker in exits:
        print(f"SELL_VOL exit: {ticker}")
    if not pending and not buybacks:
        return 0
    lines = [*pending.values(), *buybacks.values()]
    if not scan.get("market_open"):
        lines.append("盘后快照 · 待开盘核价")
    notify(lines, webhook, member, post)
    for key in buybacks:
        del positions[key]
    positions.update(new_positions)
    sent.update(pending.keys())
    return len(pending) + len(buybacks)


def main():
    scan = json.loads(SNAPSHOT.read_text())
    old = json.loads(LEDGER.read_text()) if LEDGER.exists() else []
    sent = set(old if isinstance(old, list) else old["sent"])
    positions = {} if isinstance(old, list) else old["positions"]
    before = (sent.copy(), positions.copy())
    webhook = os.environ["VOL_EDGE_FEISHU_WEBHOOK"]
    if not webhook:
        raise RuntimeError("Missing Vol Edge Feishu webhook")
    count = deliver(scan, sent, webhook, os.getenv("VOL_EDGE_FEISHU_MEMBER_ID", "").strip(), positions=positions)
    if before != (sent, positions):
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        temporary = LEDGER.with_suffix(".tmp")
        temporary.write_text(json.dumps({"sent": sorted(sent), "positions": positions}, allow_nan=False))
        temporary.replace(LEDGER)
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("changed=true", file=output)
    print(f"Priority entries delivered: {count}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test-message"]:
        sample = dict(ticker="示例", expiry="示例到期日", strike=100, credit=4.0)
        notify(["【通道测试 · 虚构报价 · 无需操作】", buyback_message(sample, 3.0)],
               os.environ["VOL_EDGE_FEISHU_WEBHOOK"], os.getenv("VOL_EDGE_FEISHU_MEMBER_ID", "").strip())
        print("Feishu accepted the labeled buyback test.")
    else:
        main()
