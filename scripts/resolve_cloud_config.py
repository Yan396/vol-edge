from __future__ import annotations

import json
import os
from pathlib import Path
from urllib.request import Request, urlopen


DEFAULT_TICKERS = ["GOOG", "AMD", "META", "MSFT", "NVDA", "TSLA", "AAPL", "AMZN"]


def truthy(value: str | None) -> bool:
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def read_json(url: str) -> dict:
    if not url:
        return {}
    request = Request(url, headers={"User-Agent": "vol-edge-cloud-sync/1.0"})
    try:
        with urlopen(request, timeout=15) as response:
            value = json.load(response)
        return value if isinstance(value, dict) else {}
    except Exception:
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
    cloud = read_json(os.getenv("VOL_EDGE_CLOUD_CONFIG_URL", ""))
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
    scan_required = truthy(os.getenv("VOL_EDGE_FORCE_SCAN")) or changed or alert_mode

    write_output("tickers", ",".join(tickers))
    write_output("cloud_revision", str(revision))
    write_output("scan_required", "true" if scan_required else "false")
    write_output(
        "scan_push_enabled",
        "true" if push_routine and bool(settings.get("scan_push_enabled", False)) else "false",
    )
    write_output(
        "iv_a_push_enabled",
        "true" if push_routine and settings.get("iv_a_push_enabled") is not False else "false",
    )
    write_output("alert_mode", "true" if alert_mode else "false")


if __name__ == "__main__":
    main()
