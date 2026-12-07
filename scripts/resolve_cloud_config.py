from __future__ import annotations

import json
import os
from datetime import datetime, time, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


DEFAULT_TICKERS = ["GOOG", "AMD", "META", "MSFT", "NVDA", "TSLA", "AAPL", "AMZN"]


def scan_due(current: dict, changed: bool, force: bool, now: datetime | None = None) -> tuple[bool, str]:
    """Use execution time, not the scheduled event's time (queued runs can be late)."""
    now = now or datetime.now(timezone.utc)
    if force:
        return True, "forced"
    local = now.astimezone(ZoneInfo("America/New_York"))
    if local.weekday() >= 5 or not time(9, 30) <= local.time() < time(16, 10):
        return False, "outside_regular_session"
    if changed:
        return True, "watchlist_changed"
    try:
        scanned = datetime.fromisoformat(str(current.get("scanned_at", "")).replace("Z", "+00:00"))
        if scanned.tzinfo is None:
            scanned = scanned.replace(tzinfo=timezone.utc)
        age = (now - scanned).total_seconds()
        scanned_local = scanned.astimezone(ZoneInfo("America/New_York"))
        same_session = scanned_local.date() == local.date() and scanned_local.time() >= time(9, 30)
        if same_session and 0 <= age < 12 * 60:
            return False, "snapshot_recent"
    except (TypeError, ValueError):
        pass
    return True, "snapshot_due"


def truthy(value: str | None) -> bool:
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def read_json(url: str, required: bool = False) -> dict:
    if not url:
        return {}
    request = Request(url, headers={"User-Agent": "vol-edge-cloud-sync/1.0"})
    try:
        with urlopen(request, timeout=15) as response:
            value = json.load(response)
        if not isinstance(value, dict):
            raise ValueError("Expected a JSON object")
        return value
    except Exception as exc:
        if required:
            raise RuntimeError("Cloud configuration unavailable; refusing to replace the shared watchlist with defaults") from exc
        return {}


def normalize_tickers(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for item in value:
        ticker = str(item).strip().upper()
        if ticker and ticker not in out:
            out.append(ticker)
    return out[:40]


def write_output(name: str, value: str) -> None:
    output_file = os.getenv("GITHUB_OUTPUT")
    if output_file:
        with Path(output_file).open("a", encoding="utf-8") as handle:
            handle.write(f"{name}={value}\n")
    else:
        print(f"{name}={value}")


def main() -> None:
    cloud_url = os.getenv("VOL_EDGE_CLOUD_CONFIG_URL", "")
    try:
        cloud = read_json(cloud_url, required=bool(cloud_url))
    except RuntimeError:
        recovery_url = os.getenv("VOL_EDGE_SHARED_CONFIG_RECOVERY_URL", "")
        if not recovery_url:
            raise
        # The previous function deployment reads the same site-scoped Netlify Blob.
        cloud = read_json(recovery_url, required=True)
    if cloud_url and not normalize_tickers(cloud.get("tickers")):
        raise RuntimeError("Cloud configuration has no valid watchlist; scan aborted")
    current = read_json(os.getenv("VOL_EDGE_CURRENT_MANIFEST_URL", ""))

    tickers = normalize_tickers(cloud.get("tickers")) or normalize_tickers(
        os.getenv("VOL_EDGE_FALLBACK_TICKERS", "").split(",")
    ) or DEFAULT_TICKERS
    settings = cloud.get("settings") if isinstance(cloud.get("settings"), dict) else {}
    revision = int(cloud.get("revision") or 0)
    current_revision = current.get("cloud_revision")
    changed = current_revision is None or int(current_revision or 0) != revision
    alert_mode = settings.get("alert_mode") is not False
    push_routine = truthy(os.getenv("VOL_EDGE_PUSH_ROUTINE"))
    scan_required, reason = scan_due(current, changed, truthy(os.getenv("VOL_EDGE_FORCE_SCAN")))

    write_output("tickers", ",".join(tickers))
    write_output("cloud_revision", str(revision))
    write_output("scan_required", "true" if scan_required else "false")
    write_output("scan_reason", reason)
    write_output(
        "scan_push_enabled",
        "true" if push_routine and bool(settings.get("scan_push_enabled", False)) else "false",
    )
    write_output(
        "iv_a_push_enabled",
        "true" if push_routine and settings.get("iv_a_push_enabled") is not False else "false",
    )
    write_output("priority_enabled", "true" if settings.get("iv_a_push_enabled") is not False and not truthy(os.getenv("VOL_EDGE_DISABLE_ALERTS")) else "false")
    write_output("alert_mode", "true" if alert_mode else "false")


if __name__ == "__main__":
    main()
