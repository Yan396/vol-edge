"""Forward-only long-straddle observations; no broker or order interface."""
import hashlib
import json
import math
import os
import subprocess
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

ET = ZoneInfo("America/New_York")
HOST = "https://api.massive.com"
BOOK = Path(".vol-edge-alerts/paper.json")


def save(book):
    BOOK.write_text(json.dumps(book, allow_nan=False))
    subprocess.run(["node", "frontend/paper_store.mjs", "save"], check=True)


def get(path, **params):
    key = os.environ["MASSIVE_API_KEY"]
    response = requests.get(HOST + path, params=params,
                            headers={"Authorization": "Bearer " + key}, timeout=12)
    response.raise_for_status()
    return response.json()


def liquid_leg(item, timestamp):
    q = item.get("last_quote") or {}
    stamp = q.get("last_updated", 0) / 1e9
    bid, ask = q.get("bid", 0), q.get("ask", 0)
    if (q.get("timeframe") != "REAL-TIME" or not 0 <= timestamp - stamp <= 60
            or not (0 < bid <= ask and math.isfinite(ask))
            or min(q.get("ask_size", 0), q.get("bid_size", 0)) < 1):
        return None
    return dict(contract=item["details"]["ticker"], bid=bid, ask=ask,
                spread=round(ask-bid, 4), timestamp=stamp)


def pair(row, expiry):
    ticker, reference = row["ticker"], row["price"]
    data = get("/v3/snapshot/options/" + ticker, expiration_date=expiry,
               **{"strike_price.gte": reference * .95, "strike_price.lte": reference * 1.05,
                  "limit": 250})
    if data.get("next_url"):
        return None  # Cannot establish the nearest strike from a truncated chain.
    strikes = {}
    spots = []
    stamp = datetime.now(timezone.utc).timestamp()
    for item in data.get("results", []):
        d, u = item["details"], item.get("underlying_asset") or {}
        if (d.get("shares_per_contract") != 100 or d.get("additional_underlyings")
                or d.get("expiration_date") != expiry):
            continue
        if u.get("timeframe") == "REAL-TIME" and 0 <= stamp-u.get("last_updated", 0)/1e9 <= 60:
            if u.get("price", 0) > 0:
                spots.append((u["last_updated"], u["price"]))
        strikes.setdefault(d["strike_price"], {})[d["contract_type"]] = item
    if not spots or not strikes:
        return None
    spot = max(spots)[1]
    if not min(strikes) <= spot <= max(strikes):
        return None
    strike = min(strikes, key=lambda k: (abs(k-spot), k))
    legs = [liquid_leg(strikes[strike].get(side, {}), stamp) for side in ("call", "put")]
    if not all(legs) or abs(legs[0]["timestamp"]-legs[1]["timestamp"]) > 15:
        return None
    return dict(strike=strike, spot=spot, call=legs[0], put=legs[1],
                debit=round(100 * sum(x["ask"] for x in legs), 2))


def control_day(symbol, day):
    monday = day - timedelta(days=day.weekday())
    seed = f"vol-edge-forward-v1/{symbol}/{monday}".encode()
    return day.weekday() == int.from_bytes(hashlib.sha256(seed).digest()[:8], "big") % 5


def settle(book, today):
    changed = False
    for pos in book.values():
        if pos.get("status") != "open" or pos["expiry"] >= today.isoformat():
            continue
        s, e = pos["symbol"], pos["expiry"]
        since = pos["entry_et"][:10]
        splits = get("/stocks/v1/splits", ticker=s,
                     **{"execution_date.gt": since, "execution_date.lte": e})
        if splits.get("results"):
            pos["status"] = "corporate_action_review"
        else:
            bars = get(f"/v2/aggs/ticker/{s}/range/1/day/{e}/{e}", adjusted="false")
            results = bars.get("results", [])
            if not results:
                continue
            bar = results[0]
            if datetime.fromtimestamp(bar["t"]/1000, ET).date().isoformat() != e:
                continue
            close = bar["c"]
            if not math.isfinite(close) or close <= 0:
                continue
            pos.update(status="settled", close=close,
                       gross_pnl=round(100 * abs(close-pos["strike"])-pos["debit"], 2))
        changed = True
    return changed


def compare(book):
    signals = [(k, p) for k, p in sorted(book.items()) if k.startswith("signal/") and p["status"] == "settled"]
    controls = {k:p for k,p in book.items() if k.startswith("control/") and p["status"] == "settled"}
    differences = []
    for _, sig in signals:
        a = datetime.fromisoformat(sig["entry_et"])
        matches = []
        for key, ctl in controls.items():
            b = datetime.fromisoformat(ctl["entry_et"])
            gap = abs((a.date()-b.date()).days)
            dte_diff = abs((date.fromisoformat(sig["expiry"])-a.date()).days -
                           (date.fromisoformat(ctl["expiry"])-b.date()).days)
            if (sig["symbol"] == ctl["symbol"] and 0 < gap <= 30 and dte_diff <= 2
                    and abs((a.hour*60+a.minute)-(b.hour*60+b.minute)) <= 60
                    and sig.get("earnings") == ctl.get("earnings")):
                matches.append((dte_diff, gap, key))
        if matches:
            ctl = controls.pop(min(matches)[2])
            differences.append(sig["gross_pnl"]/sig["debit"] - ctl["gross_pnl"]/ctl["debit"])
    print(f"Settled signals: {len(signals)}; matched pairs: {len(differences)}")
    if differences:
        print(f"Mean matched return difference (before fees): {100*sum(differences)/len(differences):.2f} pp")


def message(pos, member):
    lines = ["🔎 前向模拟观察 ｜ Grade A + BUY_VOL"]
    if member and member != "all" and all(c.isalnum() or c in "_-" for c in member):
        lines.append(f'<at user_id="{member}">Yuehan</at>')
    lines.append(f"{pos['symbol']} ｜ {pos['expiry']} ｜ {pos['strike']:g} 跨式")
    for side in ("call", "put"):
        q = pos[side]
        lines.append(f"{side.upper()} bid {q['bid']:.2f} / ask {q['ask']:.2f} ｜ 价差 {q['spread']:.2f}")
    lines.append(f"模拟买入 1 组 ${pos['debit']:,.2f} ｜ 美东 {pos['entry_et'][11:19]} ｜ 未计佣金")
    return "\n".join(lines)


def main():
    if not os.getenv("MASSIVE_API_KEY"):
        print("::warning::Forward research inactive: timestamped OPRA quote feed not configured.")
        return
    subprocess.run(["node", "frontend/paper_store.mjs", "load"], check=True)
    book = json.loads(BOOK.read_text())
    now = datetime.now(ET)
    if settle(book, now.date()):
        save(book)
    compare(book)
    scan = json.loads(Path("frontend/public/data/cache.json").read_text())
    age = (now - datetime.fromisoformat(scan["scanned_at"])).total_seconds()
    if not (0 <= age <= 600 and scan.get("market_open") and now.weekday() < 5
            and time(9,30) <= now.time() < time(16)):
        return
    for row in scan["signals"]:
        s = row["ticker"]
        e = str(row.get("expiry", "")).replace("/", "-")
        if not e or e <= now.date().isoformat() or not row.get("price"):
            continue
        is_signal = row.get("signal") == "BUY_VOL" and str(row.get("iv_grade", "")).startswith("A")
        keys = []
        if is_signal:
            keys.append(f"signal/{s}/{e}")
        if control_day(s, now.date()):
            keys.append(f"control/{s}/{now.date()}")
        keys = [key for key in keys if key not in book]
        if not keys:
            continue
        q = pair(row, e)
        if q is None:
            continue
        pos = dict(**q, symbol=s, expiry=e, status="open", signal_at_entry=is_signal,
                   entry_et=datetime.now(ET).isoformat(), scan_at=scan["scanned_at"],
                   earnings=row.get("earnings_flag"), source="Massive OPRA snapshot")
        for key in keys:
            book[key] = pos.copy()
        save(book)  # Persist simulated entry before any external notification.
        if any(key.startswith("signal/") for key in keys):
            response = requests.post(os.environ["VOL_EDGE_FEISHU_WEBHOOK"],
                json={"msg_type":"text","content":{"text":message(pos, os.getenv("VOL_EDGE_FEISHU_MEMBER_ID",""))}},
                timeout=12)
            response.raise_for_status()
            payload = response.json()
            if payload.get("code", payload.get("StatusCode")) != 0:
                raise RuntimeError("Feishu rejected the research notification")
            book[f"signal/{s}/{e}"]["notified"] = True
            save(book)


if __name__ == "__main__":
    main()
