import asyncio
import json
import math
import os
from datetime import datetime, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend import scanner
from scripts.scan_validation import grade_a, usable_signal

load_dotenv()

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
CACHE_FILE = os.path.join(DATA_DIR, "cache.json")
WATCHLIST_FILE = os.path.join(DATA_DIR, "watchlist.json")
MOMENTUM_FILE = os.path.join(DATA_DIR, "momentum_history.json")

WATCHLIST_PATH = WATCHLIST_FILE
CACHE_PATH = CACHE_FILE
SETTINGS_PATH = os.path.join(DATA_DIR, "settings.json")
HISTORY_PATH = os.path.join(DATA_DIR, "scan_history.json")
MOMENTUM_HISTORY_PATH = MOMENTUM_FILE
os.makedirs(DATA_DIR, exist_ok=True)
scan_cache: dict[str, Any] = {}
momentum_history_cache: dict[str, Any] = {}

DEFAULT_WATCHLIST = ["GOOG", "AMD", "META", "MSFT", "NVDA", "TSLA", "AAPL", "AMZN"]
DEFAULT_SETTINGS: dict[str, Any] = {
    "ibkr_enabled": True,
    "ibkr_host": os.getenv("IBKR_HOST", "127.0.0.1"),
    "ibkr_port": int(os.getenv("IBKR_PORT", "4002")),
    "ibkr_client_id": 12,
    "sell_threshold": 5.0,
    "buy_threshold": -5.0,
    "earnings_buffer_days": 7,
    "forecast_horizon": 12,
    "portfolio_size": 100000.0,
    "feishu_webhook": "",
    "scan_push_enabled": False,
    "iv_a_push_enabled": False,
    "alert_mode": False,
    "alert_sensitivity": "flip_only",  # "flip_only" | "edge_every_scan"
    "last_alert_sent": "",
}


def _truthy_push_flag(value: Any) -> bool:
    """Explicit on/off for Feishu toggles (avoids bool('false') == True)."""
    if value is True:
        return True
    if value is False or value is None:
        return False
    if isinstance(value, str):
        return value.strip().lower() in ("true", "1", "yes", "on")
    if isinstance(value, (int, float)):
        return value == 1
    return False


def _ensure_data_dir() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)


def _read_json(path: str, default: Any) -> Any:
    _ensure_data_dir()
    if not os.path.exists(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _write_json(path: str, data: Any) -> None:
    _ensure_data_dir()
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def _is_stale_scan(scanned_at: str) -> bool:
    if not scanned_at:
        return True
    try:
        ts = datetime.fromisoformat(scanned_at)
    except Exception:
        return True
    ts = ts.astimezone(timezone.utc)
    age = (datetime.now(timezone.utc) - ts).total_seconds()
    return age < -60 or age > 1800


def load_watchlist() -> list[str]:
    raw = _read_json(WATCHLIST_PATH, DEFAULT_WATCHLIST)
    if isinstance(raw, list):
        return [str(t).strip().upper() for t in raw if str(t).strip()]
    return list(DEFAULT_WATCHLIST)


def save_watchlist(tickers: list[str]) -> None:
    _write_json(WATCHLIST_PATH, sorted(set(t.upper() for t in tickers if t.strip())))


def load_settings() -> dict[str, Any]:
    merged = dict(DEFAULT_SETTINGS)
    disk = _read_json(SETTINGS_PATH, {})
    if isinstance(disk, dict):
        merged.update(disk)
    return merged


def save_settings(settings: dict[str, Any]) -> dict[str, Any]:
    merged = load_settings()
    merged.update(settings)
    _write_json(SETTINGS_PATH, merged)
    return merged


def apply_scanner_globals(settings: dict[str, Any]) -> None:
    scanner.EDGE_SELL_THRESHOLD = float(settings.get("sell_threshold", 5.0))
    scanner.EDGE_BUY_THRESHOLD = float(settings.get("buy_threshold", -5.0))
    scanner.EARNINGS_BUFFER_DAYS = int(settings.get("earnings_buffer_days", 7))
    scanner.FORECAST_HORIZON = int(settings.get("forecast_horizon", 12))
    scanner.IBKR_HOST = str(settings.get("ibkr_host", "127.0.0.1"))
    scanner.IBKR_PORT = int(settings.get("ibkr_port", 4002))
    scanner.IBKR_CLIENT_ID = int(settings.get("ibkr_client_id", 12))
    scanner.MOMENTUM_HISTORY_PATH = str(MOMENTUM_HISTORY_PATH)


def _normalize_vix_baseline(v: Any) -> float:
    try:
        val = float(v)
        if not math.isfinite(val) or val < 0 or val > 20:
            return 5.17
        return round(val, 2)
    except Exception:
        return 5.17


def _is_us_market_open_now() -> bool:
    now_et = datetime.now(ZoneInfo("America/New_York"))
    if now_et.weekday() >= 5:
        return False
    hm = now_et.hour * 60 + now_et.minute
    return (9 * 60 + 30) <= hm < (16 * 60)


def _cached_baseline() -> float:
    cached = _read_json(CACHE_PATH, {})
    if isinstance(cached, dict):
        return _normalize_vix_baseline(cached.get("vix_baseline"))
    return 5.17


def _scan_one_ticker(
    ticker: str,
    vix_baseline: float,
    use_ibkr: bool,
    market_open: bool,
    cached_iv_data: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    try:
        sig = scanner.build_signal(
            ticker.upper(),
            vix_baseline,
            use_ibkr,
            market_open=market_open,
            cached_iv_data=cached_iv_data,
        )
        return sig.to_dict()
    except Exception as e:
        return {"ticker": ticker, "signal": "NO_DATA", "error": str(e)}


async def run_parallel_scan(tickers: list[str], use_ibkr: bool, persist_cache: bool = True) -> dict[str, Any]:
    settings = load_settings()
    apply_scanner_globals(settings)
    loop = asyncio.get_event_loop()
    vix_raw = await loop.run_in_executor(None, scanner.get_dynamic_vix_baseline)
    vix_baseline = _normalize_vix_baseline(vix_raw)
    market_open = _is_us_market_open_now()
    cached_scan = _read_json(CACHE_PATH, {})
    cached_by_ticker: dict[str, Any] = {}
    if isinstance(cached_scan, dict):
        for row in cached_scan.get("signals", []) or []:
            if isinstance(row, dict):
                sym = str(row.get("ticker", "")).upper()
                if sym:
                    cached_by_ticker[sym] = row
    # Sequential Yahoo calls with a short pause — parallel scans trip 429 rate limits and
    # produce IV=0 / price=0 while GARCH may still return numbers (looks like "NO DATA").
    results: list[dict[str, Any]] = []
    for t in tickers:
        cached_iv = cached_by_ticker.get(t.upper())
        r = await loop.run_in_executor(
            None,
            _scan_one_ticker,
            t,
            vix_baseline,
            use_ibkr,
            market_open,
            cached_iv,
        )
        results.append(r)
        await asyncio.sleep(0.65)
    out = {
        "signals": list(results),
        "vix_baseline": vix_baseline,
        "market_open": market_open,
        "scanned_at": datetime.now(timezone.utc).isoformat(),
        "count": len(results),
    }
    if persist_cache:
        global scan_cache
        scan_cache = dict(out)
        _write_json(CACHE_PATH, scan_cache)
        _append_scan_history(scan_cache)
    # Feishu: only after a full watchlist scan (persist_cache=True). Custom ?tickers= scans never push.
    webhook = settings.get("feishu_webhook") or ""
    if persist_cache and isinstance(webhook, str) and webhook.strip():
        scan_push_enabled = _truthy_push_flag(settings.get("scan_push_enabled"))
        iv_a_push_enabled = _truthy_push_flag(settings.get("iv_a_push_enabled"))
        if os.getenv("VOL_EDGE_DISABLE_FEISHU_SCAN", "").strip().lower() in ("1", "true", "yes"):
            scan_push_enabled = False
        if os.getenv("VOL_EDGE_DISABLE_FEISHU_IV_A", "").strip().lower() in ("1", "true", "yes"):
            iv_a_push_enabled = False
        if scan_push_enabled:
            await loop.run_in_executor(None, _push_feishu, out, webhook.strip())
        if iv_a_push_enabled:
            await loop.run_in_executor(None, _push_feishu_iv_a, out, webhook.strip())
    return out


def _append_scan_history(scan: dict[str, Any]) -> None:
    entry = {
        "scanned_at": scan.get("scanned_at", ""),
        "by_ticker": {},
    }
    for s in scan.get("signals", []):
        if not isinstance(s, dict):
            continue
        sym = str(s.get("ticker", "")).upper()
        if not sym:
            continue
        entry["by_ticker"][sym] = {
            "net_edge": s.get("net_edge"),
            "signal": s.get("signal"),
        }
    hist = _read_json(HISTORY_PATH, [])
    if not isinstance(hist, list):
        hist = []
    hist.append(entry)
    hist = hist[-50:]
    _write_json(HISTORY_PATH, hist)


def _push_feishu(scan: dict[str, Any], webhook_url: str) -> None:
    lines = ["**Vol Edge Dashboard — scan**\n"]
    rows = [s for s in scan.get("signals", []) if isinstance(s, dict)]
    signals = sorted(
        [s for s in rows if usable_signal(s)],
        key=lambda x: -(x.get("net_edge") or 0),
    )
    for s in signals:
        ticker = s.get("ticker", "?")
        ne = s.get("net_edge")
        sig = s.get("signal", "")
        lines.append(f"**{ticker}** | edge {ne} | {sig}")
    missing = [str(s.get("ticker", "?")) for s in rows if not usable_signal(s)]
    if missing:
        lines.append(f"数据未齐（不生成信号）：{', '.join(missing)}")
    body = {"msg_type": "text", "content": {"text": "\n".join(lines)}}
    try:
        requests.post(webhook_url, json=body, timeout=10)
    except Exception:
        pass


def _push_feishu_iv_a(scan: dict[str, Any], webhook_url: str) -> None:
    signals = [s for s in scan.get("signals", []) if isinstance(s, dict)]
    iv_a = [s for s in signals if grade_a(s)]
    if not iv_a:
        return
    lines = ["💎 Vol Edge Dashboard — IV$ Grade A"]
    for s in iv_a:
        ticker = str(s.get("ticker", "?"))
        iv_label = str(s.get("iv_grade", "A"))
        ivp = s.get("ivp")
        net_edge = s.get("net_edge")
        signal = s.get("signal", "")
        lines.append(f"{ticker} | {iv_label} | IVP {ivp} | edge {net_edge} | {signal}")
    body = {"msg_type": "text", "content": {"text": "\n".join(lines)}}
    try:
        requests.post(webhook_url, json=body, timeout=10)
    except Exception:
        pass


def _push_feishu_alert(webhook_url: str, msg: str) -> bool:
    body = {"msg_type": "text", "content": {"text": msg}}
    try:
        resp = requests.post(webhook_url, json=body, timeout=10)
        return 200 <= resp.status_code < 300
    except Exception:
        return False


def _to_signal(net_edge: float, atm_iv: float, garch_rv: float) -> str:
    if not scanner.positive(atm_iv) or not scanner.positive(garch_rv) or not math.isfinite(net_edge):
        return "NO_DATA"
    if net_edge >= scanner.EDGE_SELL_THRESHOLD:
        return "SELL_VOL"
    if net_edge <= scanner.EDGE_BUY_THRESHOLD:
        return "BUY_VOL"
    return "NEUTRAL"


def _is_signal_flip(prev_sig: str, new_sig: str) -> bool:
    if prev_sig == new_sig:
        return False
    return (
        (prev_sig == "NEUTRAL" and new_sig in {"SELL_VOL", "BUY_VOL"})
        or (new_sig == "NEUTRAL" and prev_sig in {"SELL_VOL", "BUY_VOL"})
        or (prev_sig in {"SELL_VOL", "BUY_VOL"} and new_sig in {"SELL_VOL", "BUY_VOL"} and prev_sig != new_sig)
    )


def _cached_iv_grade_letter(value: Any) -> Optional[str]:
    if value is None:
        return None
    s = str(value).strip()
    if not s or s.upper() in {"N/A", "?"}:
        return None
    first = s[:1].upper()
    return first if first in {"A", "B", "C", "D"} else None


app = FastAPI(title="Vol Edge Dashboard API")
frontend_url = os.getenv("FRONTEND_URL", "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "https://*.vercel.app",
        frontend_url,
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class WatchlistBody(BaseModel):
    tickers: list[str]


class WatchlistAddBody(BaseModel):
    ticker: str


class SettingsBody(BaseModel):
    ibkr_enabled: Optional[bool] = None
    ibkr_host: Optional[str] = None
    ibkr_port: Optional[int] = None
    ibkr_client_id: Optional[int] = None
    sell_threshold: Optional[float] = None
    buy_threshold: Optional[float] = None
    earnings_buffer_days: Optional[int] = None
    forecast_horizon: Optional[int] = None
    portfolio_size: Optional[float] = None
    feishu_webhook: Optional[str] = None
    scan_push_enabled: Optional[bool] = None
    iv_a_push_enabled: Optional[bool] = None
    alert_mode: Optional[bool] = None
    alert_sensitivity: Optional[str] = None
    last_alert_sent: Optional[str] = None
    watchlist: Optional[list[str]] = None


@app.get("/api/scan")
async def api_scan(tickers: Optional[str] = None):
    custom_ticker_scan = bool(tickers)
    if tickers:
        tick_list = [t.strip() for t in tickers.split(",") if t.strip()]
    else:
        tick_list = load_watchlist()
    if not tick_list:
        raise HTTPException(status_code=400, detail="Watchlist is empty")
    settings = load_settings()
    use_ibkr = bool(settings.get("ibkr_enabled"))
    return await run_parallel_scan(tick_list, use_ibkr, persist_cache=not custom_ticker_scan)


@app.get("/api/scan/cached")
def api_scan_cached():
    global scan_cache
    if not scan_cache:
        loaded = _read_json(CACHE_PATH, None)
        if isinstance(loaded, dict) and loaded:
            scan_cache = loaded
    if scan_cache:
        out = dict(scan_cache)
        out["is_stale"] = _is_stale_scan(str(out.get("scanned_at", "")))
        try:
            out["scanned_at"] = datetime.fromisoformat(out["scanned_at"]).astimezone(timezone.utc).isoformat()
        except (TypeError, ValueError):
            pass
        return out
    return {"signals": [], "vix_baseline": 0, "scanned_at": "", "count": 0, "is_stale": True}


@app.get("/api/ticker/{symbol}")
async def api_ticker(symbol: str):
    settings = load_settings()
    apply_scanner_globals(settings)
    use_ibkr = bool(settings.get("ibkr_enabled"))
    loop = asyncio.get_event_loop()
    vix_baseline = _cached_baseline()
    market_open = _is_us_market_open_now()
    cached = _read_json(CACHE_PATH, {})
    cached_row = None
    if isinstance(cached, dict):
        for row in cached.get("signals", []) or []:
            if isinstance(row, dict) and str(row.get("ticker", "")).upper() == symbol.upper():
                cached_row = row
                break
    return await loop.run_in_executor(
        None, _scan_one_ticker, symbol, vix_baseline, use_ibkr, market_open, cached_row
    )


@app.get("/api/market-status")
def api_market_status():
    return {
        "market_open": _is_us_market_open_now(),
        "timezone": "America/New_York",
        "hours": "Mon-Fri 09:30-16:00 ET",
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "time": datetime.now().isoformat()}


@app.get("/api/ticker/{symbol}/vol_series")
async def api_ticker_vol_series(symbol: str, days: int = 30):
    loop = asyncio.get_event_loop()

    def _run():
        return scanner.garch_conditional_vol_series(symbol.upper(), tail_days=min(max(days, 5), 90))

    try:
        return await loop.run_in_executor(None, _run)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@app.get("/api/ticker/{symbol}/edge_history")
def api_edge_history(symbol: str, limit: int = 20):
    sym = symbol.upper()
    hist = _read_json(HISTORY_PATH, [])
    if not isinstance(hist, list):
        return {"ticker": sym, "points": []}
    points = []
    for entry in hist:
        if not isinstance(entry, dict):
            continue
        bt = entry.get("by_ticker") or {}
        if sym not in bt:
            continue
        points.append(
            {
                "scanned_at": entry.get("scanned_at", ""),
                "net_edge": bt[sym].get("net_edge"),
                "signal": bt[sym].get("signal"),
            }
        )
    points = points[-limit:]
    return {"ticker": sym, "points": points}


@app.get("/api/ticker/{symbol}/earnings-play")
async def api_ticker_earnings_play(symbol: str):
    settings = load_settings()
    apply_scanner_globals(settings)
    use_ibkr = bool(settings.get("ibkr_enabled"))
    market_open = _is_us_market_open_now()
    cached = _read_json(CACHE_PATH, {})
    cached_row = None
    if isinstance(cached, dict):
        for row in cached.get("signals", []) or []:
            if isinstance(row, dict) and str(row.get("ticker", "")).upper() == symbol.upper():
                cached_row = row
                break
    vix_baseline = _cached_baseline()
    loop = asyncio.get_event_loop()
    sig = await loop.run_in_executor(
        None, _scan_one_ticker, symbol, vix_baseline, use_ibkr, market_open, cached_row
    )
    if not isinstance(sig, dict):
        raise HTTPException(status_code=400, detail="Could not compute signal")

    days_to_earnings = sig.get("days_to_earnings")
    if days_to_earnings is None or int(days_to_earnings) > 7:
        return {
            "eligible": False,
            "reason": "Not within earnings window (<= 7 days)",
            "days_to_earnings": days_to_earnings,
        }

    try:
        expiry = str(sig.get("expiry") or "")
        if expiry:
            exp_dt = datetime.strptime(expiry, "%Y/%m/%d")
            dte_exp = max(1, (exp_dt - datetime.now()).days)
        else:
            dte_exp = int(settings.get("forecast_horizon", 12))
        analysis = await loop.run_in_executor(
            None,
            scanner.earnings_play_analysis,
            symbol.upper(),
            float(sig.get("price") or 0),
            float(sig.get("atm_iv") or 0),
            float(sig.get("skew_25d") or 0),
            dte_exp,
        )
        analysis["eligible"] = True
        analysis["days_to_earnings"] = days_to_earnings
        return analysis
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@app.get("/api/ticker/{symbol}/momentum-buy")
async def api_ticker_momentum_buy(symbol: str):
    settings = load_settings()
    apply_scanner_globals(settings)
    use_ibkr = bool(settings.get("ibkr_enabled"))
    market_open = _is_us_market_open_now()
    cached = _read_json(CACHE_PATH, {})
    cached_row = None
    if isinstance(cached, dict):
        for row in cached.get("signals", []) or []:
            if isinstance(row, dict) and str(row.get("ticker", "")).upper() == symbol.upper():
                cached_row = row
                break
    vix_baseline = _cached_baseline()
    loop = asyncio.get_event_loop()
    sig = await loop.run_in_executor(
        None, _scan_one_ticker, symbol, vix_baseline, use_ibkr, market_open, cached_row
    )
    if not isinstance(sig, dict):
        raise HTTPException(status_code=400, detail="Could not compute ticker signal")

    try:
        analysis = await loop.run_in_executor(
            None,
            scanner.momentum_buy_analysis,
            symbol.upper(),
            float(sig.get("price") or 0),
            float(sig.get("atm_iv") or 0),
            sig.get("ivr"),
            sig.get("ivp"),
            False,
        )
        analysis["ticker"] = symbol.upper()
        analysis["ivr"] = sig.get("ivr")
        analysis["ivp"] = sig.get("ivp")
        analysis["atm_iv"] = float(sig.get("atm_iv") or 0)
        return analysis
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@app.get("/api/momentum-history/{symbol}")
def api_momentum_history(symbol: str, limit: int = 20):
    sym = symbol.upper()
    global momentum_history_cache
    loaded = _read_json(MOMENTUM_HISTORY_PATH, {})
    if isinstance(loaded, dict):
        momentum_history_cache = loaded
    if not isinstance(momentum_history_cache, dict):
        return {"ticker": sym, "points": []}
    arr = momentum_history_cache.get(sym, [])
    if not isinstance(arr, list):
        arr = []
    return {"ticker": sym, "points": arr[-max(1, min(limit, 50)) :]}


@app.on_event("startup")
async def load_cache_on_startup():
    global scan_cache, momentum_history_cache
    loaded_scan = _read_json(CACHE_PATH, {})
    if isinstance(loaded_scan, dict):
        scan_cache = loaded_scan
    loaded_mom = _read_json(MOMENTUM_HISTORY_PATH, {})
    if isinstance(loaded_mom, dict):
        momentum_history_cache = loaded_mom


@app.get("/api/watchlist")
def api_watchlist_get():
    return {"tickers": load_watchlist()}


@app.post("/api/watchlist")
def api_watchlist_post(body: WatchlistBody):
    save_watchlist(body.tickers)
    return {"tickers": load_watchlist()}


@app.post("/api/watchlist/add")
def api_watchlist_add(body: WatchlistAddBody):
    t = body.ticker.strip().upper()
    if not t:
        raise HTTPException(status_code=400, detail="Invalid ticker")
    cur = load_watchlist()
    if t not in cur:
        cur.append(t)
    save_watchlist(cur)
    return {"tickers": load_watchlist()}


@app.delete("/api/watchlist/{symbol}")
def api_watchlist_delete(symbol: str):
    sym = symbol.upper()
    cur = [t for t in load_watchlist() if t != sym]
    save_watchlist(cur)
    return {"tickers": cur}


@app.get("/api/settings")
def api_settings_get():
    s = load_settings()
    out = dict(s)
    out["watchlist"] = load_watchlist()
    return out


@app.post("/api/settings")
def api_settings_post(body: SettingsBody):
    patch = body.model_dump(exclude_unset=True)
    wl = patch.pop("watchlist", None)
    merged = save_settings(patch)
    if wl is not None:
        save_watchlist([str(x) for x in wl])
    merged = load_settings()
    merged["watchlist"] = load_watchlist()
    return merged


@app.post("/api/alerts/check")
async def api_alerts_check():
    settings = load_settings()
    apply_scanner_globals(settings)
    if not bool(settings.get("alert_mode", False)):
        return {"sent": 0, "checked": 0, "reason": "alert_mode_off"}
    if not _is_us_market_open_now():
        return {"sent": 0, "checked": 0, "reason": "market_closed"}

    webhook = str(settings.get("feishu_webhook") or "").strip()
    if not webhook:
        return {"sent": 0, "checked": 0, "reason": "missing_webhook"}

    sensitivity = str(settings.get("alert_sensitivity") or "flip_only")
    cached = _read_json(CACHE_PATH, {})
    if not isinstance(cached, dict):
        return {"sent": 0, "checked": 0, "reason": "no_cache"}
    signals = cached.get("signals") or []
    if not isinstance(signals, list) or not signals:
        return {"sent": 0, "checked": 0, "reason": "no_cached_signals"}

    vix_baseline = _cached_baseline()
    loop = asyncio.get_event_loop()
    sent = 0
    checked = 0
    fired: list[str] = []

    for row in signals:
        if not isinstance(row, dict):
            continue
        ticker = str(row.get("ticker", "")).upper()
        if not ticker:
            continue
        prev_signal = str(row.get("signal") or "NO_DATA")
        garch_rv = float(row.get("garch_rv") or 0)
        if not scanner.positive(garch_rv):
            continue

        checked += 1
        try:
            atm_iv, _, _ = await loop.run_in_executor(None, scanner.get_iv_ibkr, ticker, scanner.FORECAST_HORIZON)
        except Exception:
            try:
                atm_iv, _, _ = await loop.run_in_executor(None, scanner.get_iv_yfinance, ticker, scanner.FORECAST_HORIZON)
            except Exception:
                continue

        if not scanner.positive(atm_iv) or atm_iv < 0.5:
            continue
        try:
            ivr, ivp = await loop.run_in_executor(None, scanner.calculate_ivr_ivp, ticker, atm_iv)
        except Exception:
            ivr, ivp = None, None

        spread = round(atm_iv - garch_rv, 2)
        net_edge = round(spread - vix_baseline, 2)
        new_signal = _to_signal(net_edge, atm_iv, garch_rv)
        new_iv_label = scanner.iv_grade_from_ivp(ivp) if scanner.valid_ivp(ivp) else "N/A"
        new_iv_letter = new_iv_label.strip()[:1].upper()
        prev_iv_letter = _cached_iv_grade_letter(row.get("iv_grade"))

        should_flip_alert = False
        if sensitivity == "edge_every_scan":
            should_flip_alert = new_signal in {"SELL_VOL", "BUY_VOL"} and abs(net_edge) >= min(
                abs(scanner.EDGE_SELL_THRESHOLD), abs(scanner.EDGE_BUY_THRESHOLD)
            )
        else:
            should_flip_alert = _is_signal_flip(prev_signal, new_signal)

        iv_a_promotion = new_iv_letter == "A" and prev_iv_letter != "A"

        if should_flip_alert or iv_a_promotion:
            parts: list[str] = []
            if should_flip_alert:
                parts.append(
                    f"🚨 {ticker} signal flipped to {new_signal} | "
                    f"Edge: {net_edge:.2f}% | IVP: {f'{ivp:.1f}%' if ivp is not None else '不可用'}"
                )
            if iv_a_promotion:
                parts.append(
                    f"💎 {ticker} IV affordability now Grade A — Cheap "
                    f"(IVP {ivp:.1f}%) | Edge: {net_edge:.2f}% | Signal: {new_signal}"
                )
            msg = "\n".join(parts)
            ok = await loop.run_in_executor(None, _push_feishu_alert, webhook, msg)
            if ok:
                sent += 1
                fired.append(ticker)
            row["signal"] = new_signal
            row["net_edge"] = net_edge
            row["spread_iv_rv"] = spread
            row["atm_iv"] = round(atm_iv, 2)
            row["ivr"] = round(ivr, 1) if ivr is not None else None
            row["ivp"] = round(ivp, 1) if ivp is not None else None
            row["iv_grade"] = new_iv_label
            row["timestamp"] = datetime.now().isoformat()

    if sent > 0:
        settings["last_alert_sent"] = datetime.now().isoformat()
        _write_json(SETTINGS_PATH, settings)
        _write_json(CACHE_PATH, cached)

    return {
        "sent": sent,
        "checked": checked,
        "fired_tickers": fired,
        "market_open": True,
        "sensitivity": sensitivity,
        "last_alert_sent": settings.get("last_alert_sent", ""),
    }
