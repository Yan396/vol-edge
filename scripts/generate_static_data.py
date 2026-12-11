from __future__ import annotations

import asyncio
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend import main as api  # noqa: E402
from scripts.scan_validation import grade_a, usable_signal, validate_scan  # noqa: E402


PUBLIC_DATA_DIR = ROOT / "frontend" / "public" / "data"


def truthy(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def env_tickers() -> list[str]:
    raw = os.getenv("VOL_EDGE_TICKERS", "")
    if raw.strip():
        tickers = [x.strip().upper() for x in raw.replace(";", ",").split(",")]
        return [x for x in tickers if x]
    return api.load_watchlist()


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def read_remote_json(url: str, default: Any) -> Any:
    if not url:
        return default
    request = Request(url, headers={"User-Agent": "vol-edge-cloud-scan/1.0"})
    try:
        with urlopen(request, timeout=20) as response:
            return json.load(response)
    except Exception:
        return default


def signal_flip(previous: str, current: str) -> bool:
    directional = {"BUY_VOL", "SELL_VOL"}
    return (
        (previous == "NEUTRAL" and current in directional)
        or (current == "NEUTRAL" and previous in directional)
        or (previous in directional and current in directional and previous != current)
    )


def movement_alert_lines(previous_scan: dict[str, Any], scan: dict[str, Any], include_grade_a: bool) -> list[str]:
    previous_rows = {
        str(row.get("ticker", "")).upper(): row
        for row in previous_scan.get("signals", [])
        if isinstance(row, dict) and row.get("ticker")
    }
    lines: list[str] = []
    for row in scan.get("signals", []):
        if not isinstance(row, dict):
            continue
        ticker = str(row.get("ticker", "")).upper()
        previous = previous_rows.get(ticker)
        if not ticker or not previous or not usable_signal(previous) or not usable_signal(row):
            continue

        reasons: list[str] = []
        previous_signal = str(previous.get("signal") or "NO_DATA")
        current_signal = str(row.get("signal") or "NO_DATA")
        if signal_flip(previous_signal, current_signal):
            reasons.append(f"信号 {previous_signal} → {current_signal}")

        previous_edge = float(previous.get("net_edge") or 0)
        current_edge = float(row.get("net_edge") or 0)
        edge_change = current_edge - previous_edge
        if abs(edge_change) >= 5:
            reasons.append(f"净边际变化 {edge_change:+.1f}pp")

        previous_price = float(previous.get("price") or 0)
        current_price = float(row.get("price") or 0)
        if previous_price > 0 and current_price > 0:
            price_change = (current_price / previous_price - 1) * 100
            if abs(price_change) >= 3:
                reasons.append(f"价格变化 {price_change:+.1f}%")

        if include_grade_a and grade_a(row) and not grade_a(previous):
            reasons.append("IV$ 新晋 Grade A")

        if reasons:
            lines.append(
                f"{ticker} | {'；'.join(reasons)} | edge {current_edge:.1f}% | {current_signal}"
            )
    return lines


def read_text_if_exists(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None


def restore_text(path: Path, value: str | None) -> None:
    if value is None:
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value, encoding="utf-8")


def public_settings(settings: dict[str, Any]) -> dict[str, Any]:
    out = dict(settings)
    out["feishu_webhook"] = ""
    out["ibkr_enabled"] = False
    out["ibkr_host"] = ""
    out["ibkr_port"] = 0
    out["ibkr_client_id"] = 0
    return out


async def run() -> None:
    tickers = env_tickers()
    if not tickers:
        raise SystemExit("VOL_EDGE_TICKERS/watchlist is empty")

    webhook = (
        os.getenv("VOL_EDGE_FEISHU_WEBHOOK")
        or os.getenv("FEISHU_WEBHOOK")
        or ""
    ).strip()
    previous_cache = read_remote_json(os.getenv("VOL_EDGE_PREVIOUS_CACHE_URL", ""), {})

    original_settings = api.load_settings()
    original_watchlist = api.load_watchlist()
    data_snapshots = {
        name: read_text_if_exists(ROOT / "backend" / "data" / name)
        for name in ("cache.json", "scan_history.json", "momentum_history.json")
    }
    restore_local_state = not truthy(os.getenv("GITHUB_ACTIONS"))

    settings = dict(original_settings)
    settings.update(
        {
            "ibkr_enabled": False,
            "sell_threshold": env_float("VOL_EDGE_SELL_THRESHOLD", float(settings.get("sell_threshold", 5.0))),
            "buy_threshold": env_float("VOL_EDGE_BUY_THRESHOLD", float(settings.get("buy_threshold", -5.0))),
            "earnings_buffer_days": env_int(
                "VOL_EDGE_EARNINGS_BUFFER_DAYS", int(settings.get("earnings_buffer_days", 7))
            ),
            "forecast_horizon": env_int(
                "VOL_EDGE_FORECAST_HORIZON", int(settings.get("forecast_horizon", 12))
            ),
            "portfolio_size": env_float(
                "VOL_EDGE_PORTFOLIO_SIZE", float(settings.get("portfolio_size", 100000.0))
            ),
            "feishu_webhook": webhook,
            "scan_push_enabled": truthy(
                os.getenv("VOL_EDGE_SCAN_PUSH_ENABLED"),
                bool(settings.get("scan_push_enabled", False)),
            ),
            "iv_a_push_enabled": truthy(
                os.getenv("VOL_EDGE_IV_A_PUSH_ENABLED"),
                bool(webhook) or bool(settings.get("iv_a_push_enabled", False)),
            ),
            "alert_mode": truthy(os.getenv("VOL_EDGE_ALERT_MODE"), True),
            "alert_sensitivity": "flip_only",
        }
    )

    try:
        # Fresh CI runners must extend the published history, not replace it with
        # a one-scan history. Local state is still restored in the finally block.
        previous_url = os.getenv("VOL_EDGE_PREVIOUS_CACHE_URL", "")
        if previous_url and isinstance(previous_cache, dict) and previous_cache.get("signals"):
            write_json(ROOT / "backend" / "data" / "cache.json", previous_cache)
            for name, expected_type in (("scan_history.json", list), ("momentum_history.json", dict)):
                previous = read_remote_json(previous_url.rsplit("/", 1)[0] + "/" + name, None)
                if isinstance(previous, expected_type):
                    write_json(ROOT / "backend" / "data" / name, previous)
        api.save_settings(settings)
        api.save_watchlist(tickers)

        scan = await api.run_parallel_scan(tickers, use_ibkr=False, persist_cache=True)
        valid_count = validate_scan(scan, tickers)
        scan["scanned_at"] = datetime.now(timezone.utc).isoformat()
        scan["is_stale"] = False
        scan["valid_count"] = valid_count
        scan["failed_count"] = len(tickers) - valid_count
        for row in scan["signals"]:
            if not usable_signal(row) or row.get("ivp") is None:
                print(f"Data incomplete for {row['ticker']}: {'; '.join(row.get('notes') or ['SCAN_UNAVAILABLE'])}")

        if settings.get("alert_mode") and webhook and isinstance(previous_cache, dict):
            movement_lines = movement_alert_lines(
                previous_cache,
                scan,
                include_grade_a=not bool(settings.get("iv_a_push_enabled")),
            )
            if movement_lines:
                api._push_feishu_alert(
                    webhook,
                    "\n".join(["🚨 Vol Edge 异动提醒", *movement_lines]),
                )

        PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
        write_json(PUBLIC_DATA_DIR / "cache.json", scan)
        write_json(PUBLIC_DATA_DIR / "watchlist.json", tickers)
        write_json(PUBLIC_DATA_DIR / "settings_public.json", public_settings(settings))

        for name in ("scan_history.json", "momentum_history.json"):
            src = ROOT / "backend" / "data" / name
            write_json(PUBLIC_DATA_DIR / name, read_json(src, [] if name.startswith("scan") else {}))

        write_json(
            PUBLIC_DATA_DIR / "manifest.json",
            {
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "source": "github_actions" if os.getenv("GITHUB_ACTIONS") else "local",
                "cloud_revision": int(os.getenv("VOL_EDGE_CLOUD_REVISION", "0") or 0),
                "tickers": tickers,
                "count": len(scan.get("signals", [])),
                "valid_count": valid_count,
                "failed_count": len(tickers) - valid_count,
                "scanned_at": scan.get("scanned_at", ""),
                "feishu_iv_a_enabled": bool(settings.get("iv_a_push_enabled") and webhook),
                "feishu_scan_enabled": bool(settings.get("scan_push_enabled") and webhook),
                "feishu_movement_enabled": bool(settings.get("alert_mode") and webhook),
            },
        )
    finally:
        if restore_local_state:
            api.save_settings(original_settings)
            api.save_watchlist(original_watchlist)
            for name, text in data_snapshots.items():
                restore_text(ROOT / "backend" / "data" / name, text)

    print(
        f"Generated static Vol Edge data for {len(tickers)} tickers; "
        f"scan rows={len(scan.get('signals', []))}; scanned_at={scan.get('scanned_at', '')}"
    )


if __name__ == "__main__":
    asyncio.run(run())
