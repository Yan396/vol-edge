import math


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def usable_signal(row):
    return (
        row.get("signal") in {"BUY_VOL", "SELL_VOL", "NEUTRAL"}
        and all(finite(row.get(key)) and row[key] > 0 for key in ("price", "atm_iv", "garch_rv"))
        and finite(row.get("net_edge"))
    )


def grade_a(row):
    ivp = row.get("ivp")
    return usable_signal(row) and finite(ivp) and 0 <= ivp < 30 and str(row.get("iv_grade", "")).startswith("A")


def validate_scan(scan: dict, tickers: list[str]) -> int:
    rows = scan.get("signals", [])
    if [row.get("ticker") for row in rows] != tickers:
        raise RuntimeError("Scan watchlist is incomplete; refusing to publish")
    valid = sum(usable_signal(row) for row in rows)
    if not valid:
        raise RuntimeError("No valid market data; refusing to publish a fresh timestamp over failed quotes")
    return valid
