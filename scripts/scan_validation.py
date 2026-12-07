import math


def validate_scan(scan: dict, tickers: list[str]) -> int:
    rows = scan.get("signals", [])
    if [row.get("ticker") for row in rows] != tickers:
        raise RuntimeError("Scan watchlist is incomplete; refusing to publish")
    valid = sum(
        row.get("signal") != "NO_DATA"
        and all(isinstance(row.get(key), (int, float)) and math.isfinite(row[key]) and row[key] > 0 for key in ("price", "atm_iv"))
        for row in rows
    )
    if not valid:
        raise RuntimeError("No valid market data; refusing to publish a fresh timestamp over failed quotes")
    return valid
