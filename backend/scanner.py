"""
scanner.py — Vol Edge computation engine
"""
import math
import time
import warnings
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any, Callable, Optional
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import yfinance as yf
from arch import arch_model

try:
    from yfinance.exceptions import YFRateLimitError
except ImportError:  # pragma: no cover
    class YFRateLimitError(Exception):
        """Fallback for older yfinance."""

        pass

warnings.filterwarnings("ignore")


def yf_retry(fn: Callable[[], Any], retries: int = 5, base_sleep: float = 1.5) -> Any:
    """Yahoo intermittently returns 429; back off instead of silently returning zeros."""
    last_exc: Optional[BaseException] = None
    for attempt in range(retries):
        try:
            return fn()
        except (YFRateLimitError, TimeoutError, ConnectionError, OSError) as e:
            last_exc = e
            if attempt < retries - 1:
                delay = base_sleep * (2**attempt)
                time.sleep(min(delay, 30.0))
    if last_exc is not None:
        raise last_exc


def iv_grade_from_ivp(ivp: float) -> str:
    """IV affordability label from IV percentile (same bands as momentum_buy_analysis)."""
    if ivp < 30:
        return "A — Cheap"
    if ivp < 50:
        return "B — Fair"
    if ivp < 70:
        return "C — Elevated"
    return "D — Expensive"


def positive(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def valid_ivp(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and 0 <= value <= 100


class MarketDataUnavailable(ValueError):
    """No usable provider data, even if an HTTP request succeeded."""


def close_from_hist(hist: pd.DataFrame) -> pd.Series:
    if hist.empty:
        raise ValueError("empty history")
    if isinstance(hist.columns, pd.MultiIndex):
        close = hist["Close"]
        if isinstance(close, pd.DataFrame):
            return close.iloc[:, 0].dropna()
        return close.dropna()
    return hist["Close"].dropna()


def get_last_price(ticker: str) -> float:
    """Avoid fast_info-only: it triggers the same fragile path; prefer history + info fallback."""
    sym = ticker.upper()
    tk = yf.Ticker(sym)

    def from_history() -> float:
        h = tk.history(period="5d", auto_adjust=False)
        if h.empty:
            return 0.0
        s = close_from_hist(h)
        return float(s.iloc[-1])

    try:
        p = yf_retry(from_history)
        if p > 0:
            return round(p, 4)
    except Exception:
        pass

    try:
        info = yf_retry(lambda: tk.info, retries=3, base_sleep=2.0)
        if isinstance(info, dict):
            for k in ("regularMarketPrice", "currentPrice", "previousClose", "bid", "ask"):
                v = info.get(k)
                if v and float(v) > 0:
                    return round(float(v), 4)
    except Exception:
        pass

    try:

        def _fast():
            return float(tk.fast_info["last_price"] or 0)

        p = yf_retry(_fast, retries=3, base_sleep=2.0)
        return round(p, 4) if p > 0 else 0.0
    except Exception:
        return 0.0


# Thresholds (overridable from settings)
EDGE_SELL_THRESHOLD = 5.0
EDGE_BUY_THRESHOLD = -5.0
EARNINGS_BUFFER_DAYS = 7
FORECAST_HORIZON = 12

IBKR_HOST = "127.0.0.1"
IBKR_PORT = 7496
IBKR_CLIENT_ID = 99
MOMENTUM_HISTORY_PATH: Optional[str] = None


@dataclass
class VolSignal:
    ticker: str
    price: float
    atm_iv: Optional[float]
    ivr: Optional[float]
    ivp: Optional[float]
    momentum_score: float
    iv_grade: str
    expected_move_pct: float
    expected_move_dollar: float
    straddle_cost_pct: float
    straddle_cost_dollar: float
    breakeven_up: float
    breakeven_down: float
    garch_rv: Optional[float]
    spread_iv_rv: Optional[float]
    vix_baseline: float
    net_edge: Optional[float]
    signal: str             # "SELL_VOL" | "BUY_VOL" | "NEUTRAL" | "NO_DATA"
    kelly_f: float
    half_kelly: float
    ou_multiplier: float
    final_size_pct: float
    skew_25d: float
    days_to_earnings: Optional[int]
    earnings_flag: bool
    expiry: str
    persistence: float      # GARCH alpha+beta (model quality indicator)
    iv_source: str          # "ibkr" or "yfinance"
    iv_timestamp: Optional[str]
    timestamp: str
    notes: list = field(default_factory=list)

    def to_dict(self):
        return {k: v for k, v in self.__dict__.items()}


def get_days_to_earnings(ticker: str) -> Optional[int]:
    try:
        tk = yf.Ticker(ticker)
        cal = tk.calendar
        if cal is None:
            return None

        # Newer yfinance may return a dict rather than DataFrame
        if isinstance(cal, dict):
            raw = cal.get("Earnings Date")
            if raw is None:
                return None
            if isinstance(raw, (list, tuple)) and raw:
                raw = raw[0]
            next_earn = pd.to_datetime(raw)
            delta = (next_earn - datetime.now()).days
            return max(0, delta)

        if hasattr(cal, "empty") and cal.empty:
            return None
        if hasattr(cal, "index") and "Earnings Date" in cal.index:
            dates = cal.loc["Earnings Date"]
            next_earn = pd.to_datetime(
                dates.iloc[0] if hasattr(dates, "iloc") else dates
            )
            delta = (next_earn - datetime.now()).days
            return max(0, delta)
    except Exception:
        pass
    return None


def get_dynamic_vix_baseline() -> float:
    try:
        vix_hist = yf_retry(lambda: yf.download("^VIX", period="2y", interval="1d", progress=False))
        spx_hist = yf_retry(lambda: yf.download("^GSPC", period="2y", interval="1d", progress=False))
        vix = close_from_hist(vix_hist)
        spx = close_from_hist(spx_hist)
        spx_rv = spx.pct_change().rolling(21).std() * np.sqrt(252) * 100
        combined = pd.concat([vix, spx_rv], axis=1).dropna()
        combined.columns = ["vix", "rv"]
        spread = (combined["vix"] - combined["rv"]).tail(252).median()
        val = float(spread)
        return round(val, 2) if not np.isnan(val) else 5.17
    except Exception:
        return 5.17


def load_price_history(ticker: str) -> pd.DataFrame:
    def fetch():
        return yf.Ticker(ticker).history(period="2y", auto_adjust=True, timeout=8)

    for attempt in range(2):
        try:
            history = yf_retry(fetch, retries=2, base_sleep=0.75)
            if not history.empty and not close_from_hist(history).empty:
                return history
        except (TimeoutError, ConnectionError, OSError, YFRateLimitError):
            if attempt:
                raise
        if not attempt:
            time.sleep(0.75)
    raise MarketDataUnavailable("Price history unavailable")


def gjr_garch_forecast(ticker: str, horizon: int = FORECAST_HORIZON, *, history=None):
    """Return annualized RV and persistence; retry the entire forecast with simple GARCH."""
    history = load_price_history(ticker) if history is None else history
    close = close_from_hist(history)
    returns = (100 * close.pct_change(fill_method=None)).replace([np.inf, -np.inf], np.nan).dropna()
    if len(returns) < 99:
        raise MarketDataUnavailable("Fewer than 99 valid daily returns for GARCH")
    error = None
    for asymmetry, distribution in ((1, "skewt"), (0, "normal")):
        try:
            model = arch_model(returns, vol="Garch", p=1, o=asymmetry, q=1, dist=distribution, rescale=True)
            res = model.fit(disp="off", show_warning=False)
            if res.convergence_flag != 0:
                raise MarketDataUnavailable("GARCH fit did not converge")
            persistence = float(res.params.get("alpha[1]", 0) + res.params.get("beta[1]", 0)
                                + 0.5 * res.params.get("gamma[1]", 0))
            variance = float(res.forecast(horizon=horizon, reindex=False).variance.values[-1, :].mean())
            scale = float(res.scale)
            if not (positive(variance) and positive(scale) and math.isfinite(persistence)):
                raise MarketDataUnavailable("GARCH forecast was invalid")
            rv = round(math.sqrt(variance * 252) / scale, 2)
            if not positive(rv):
                raise MarketDataUnavailable("GARCH forecast rounded to zero")
            return rv, round(persistence, 3)
        except Exception as exc:
            error = exc
    raise MarketDataUnavailable("Both GARCH forecasts failed") from error


def quoted_options(frame):
    fields = ["strike", "bid", "ask", "impliedVolatility"]
    if frame is None or not set(fields).issubset(frame.columns):
        return pd.DataFrame(columns=fields)
    legs = frame[fields].apply(pd.to_numeric, errors="coerce")
    finite = np.isfinite(legs).all(axis=1)
    return legs[finite & (legs["strike"] > 0) & (legs["bid"] > 0) & (legs["ask"] >= legs["bid"])
                & (legs["impliedVolatility"] >= 0.005)].sort_values("strike").drop_duplicates("strike")


def get_iv_yfinance(ticker: str, dte_target: int = 12, *, spot: Optional[float] = None):
    """Use the closest quoted straddle near spot, trying nearby expirations if necessary."""
    tk = yf.Ticker(ticker)
    exps = list(yf_retry(lambda: tk.options, retries=2, base_sleep=0.75) or ())
    today = datetime.now(ZoneInfo("America/New_York")).date()
    days = {e: (datetime.strptime(e, "%Y-%m-%d").date() - today).days for e in exps}
    candidates = sorted((e for e in days if max(1, dte_target - 9) <= days[e] <= dte_target + 9),
                        key=lambda e: (abs(days[e] - dte_target), e))[:3]
    if not candidates:
        raise MarketDataUnavailable("No listed expiration near the target")
    failure = None
    for expiry in candidates:
        try:
            chain = yf_retry(lambda: tk.option_chain(expiry), retries=2, base_sleep=0.75)
        except (ValueError, YFRateLimitError, TimeoutError, ConnectionError, OSError) as exc:
            failure = exc
            continue
        underlying = (chain.underlying or {}).get("regularMarketPrice")
        chain_spot = underlying if positive(underlying) else spot
        if not positive(chain_spot):
            chain_spot = get_last_price(ticker)
        if not positive(chain_spot):
            raise MarketDataUnavailable("No valid underlying price")
        calls, puts = quoted_options(chain.calls), quoted_options(chain.puts)
        strikes = set(calls["strike"]).intersection(puts["strike"])
        if not strikes:
            continue
        strike = min(strikes, key=lambda k: (abs(k - chain_spot), k))
        if abs(strike / chain_spot - 1) > 0.05:
            continue
        # Retain the original call-IV metric, but require both legs to have usable quotes.
        atm_iv = calls.set_index("strike").at[strike, "impliedVolatility"] * 100
        otm_puts = puts[puts["strike"] < chain_spot * 0.95]
        otm_calls = calls[calls["strike"] > chain_spot * 1.05]
        skew = (otm_puts.iloc[-1]["impliedVolatility"] - otm_calls.iloc[0]["impliedVolatility"]) * 100 if not (
            otm_puts.empty or otm_calls.empty) else 0.0
        return round(float(atm_iv), 2), round(float(skew), 2), expiry.replace("-", "/")
    raise MarketDataUnavailable("No valid near-ATM quotes across nearby expirations") from failure


def calculate_ivr_ivp(ticker: str, current_atm_iv: float, *, history=None) -> tuple[float, float]:
    """
    Use 21-day realized vol history as IV proxy to estimate IVR/IVP.
    Returns (ivr_pct, ivp_pct), both rounded to 1 decimal.
    """
    if not positive(current_atm_iv):
        raise MarketDataUnavailable("ATM IV unavailable")

    history = load_price_history(ticker) if history is None else history
    close = close_from_hist(history).tail(252)
    rv = close.pct_change(fill_method=None).rolling(21).std() * np.sqrt(252) * 100
    rv = rv.replace([np.inf, -np.inf], np.nan).dropna()
    if len(rv) < 60:
        raise MarketDataUnavailable("Fewer than 60 valid historical volatility observations for IVP")

    min_rv = float(rv.min())
    max_rv = float(rv.max())
    if max_rv <= min_rv:
        ivr = 50.0
    else:
        ivr = (current_atm_iv - min_rv) / (max_rv - min_rv) * 100
    ivr = max(0.0, min(100.0, ivr))

    ivp = float((rv <= current_atm_iv).mean() * 100)
    ivp = max(0.0, min(100.0, ivp))
    return round(ivr, 1), round(ivp, 1)


def get_iv_ibkr(ticker: str, dte_target: int = 12):
    """IBKR real-time IV; the caller owns fallback and source attribution."""
    ib = None
    try:
        from ib_insync import IB, Stock, Option, util
        util.logToConsole(False)
        ib = IB()
        ib.connect(IBKR_HOST, IBKR_PORT, clientId=IBKR_CLIENT_ID, timeout=10)
        stock = Stock(ticker, "SMART", "USD")
        ib.qualifyContracts(stock)
        ticker_data = ib.reqTickers(stock)
        spot = ticker_data[0].marketPrice() if ticker_data else None
        if not positive(spot):
            raise ValueError("No spot")
        chains = ib.reqSecDefOptParams(stock.symbol, "", stock.secType, stock.conId)
        if not chains:
            raise ValueError("No chains")
        chain = chains[0]
        today = datetime.now()
        expiries = sorted([
            e for e in chain.expirations
            if (datetime.strptime(e, "%Y%m%d") - today).days >= dte_target - 2
        ])
        if not expiries:
            raise ValueError("No expiry")
        expiry = expiries[0]
        strikes = sorted(chain.strikes)
        atm_strike = min(strikes, key=lambda x: abs(x - spot))

        def get_opt_iv(strike, right):
            opt = Option(ticker, expiry, strike, right, "SMART")
            try:
                ib.qualifyContracts(opt)
                tickers = ib.reqTickers(opt)
                if tickers and tickers[0].modelGreeks:
                    value = tickers[0].modelGreeks.impliedVol
                    return value * 100 if positive(value) else None
            except Exception:
                pass
            return None

        atm_iv   = get_opt_iv(atm_strike, "C")
        if not positive(atm_iv):
            raise MarketDataUnavailable("No usable IBKR ATM quote")
        put_iv   = get_opt_iv(round(spot * 0.90 / 5) * 5, "P")
        call_iv  = get_opt_iv(round(spot * 1.10 / 5) * 5, "C")
        skew = (put_iv - call_iv) if (put_iv and call_iv) else 0.0
        exp_str = datetime.strptime(expiry, "%Y%m%d").strftime("%Y/%m/%d")
        return round(atm_iv, 2), round(skew, 2), exp_str
    finally:
        if ib is not None and ib.isConnected():
            ib.disconnect()


def compute_ou_multiplier(spread: float) -> float:
    spread_mean, spread_std = 8.0, 6.0
    z = (spread - spread_mean) / spread_std
    if abs(z) > 2.5:
        return 0.7
    if abs(z) > 1.5:
        return 1.1
    return 1.4


def compute_kelly(net_edge: float, iv: float):
    if abs(net_edge) < 1.0 or iv <= 0:
        return 0.0, 0.0
    edge_ratio = abs(net_edge) / iv
    p_win = min(0.75, 0.5 + edge_ratio * 0.5)
    kelly = max(0, (2 * p_win - 1)) * 100
    return round(kelly, 2), round(kelly / 2, 2)


def build_signal(
    ticker: str,
    vix_baseline: float,
    use_ibkr: bool = False,
    market_open: bool = True,
    cached_iv_data: Optional[dict] = None,
) -> VolSignal:
    notes = []
    history = None
    try:
        history = load_price_history(ticker)
    except Exception:
        notes.append("PRICE_HISTORY_UNAVAILABLE")
    price = get_last_price(ticker)
    if not positive(price) and history is not None:
        price = float(close_from_hist(history).iloc[-1])
        if positive(price):
            notes.append("PRICE_FROM_DAILY_HISTORY")
    if not positive(price):
        price = 0.0
        notes.append("PRICE_UNAVAILABLE")

    iv_timestamp = datetime.now(timezone.utc).isoformat()
    atm_iv: Optional[float] = None
    skew_25d: float = 0.0
    expiry: str = "N/A"
    iv_source = "error"

    # Cloud has no broker gateway; never label a Yahoo retry as IBKR.
    attempts = []
    if use_ibkr and market_open:
        attempts.append(("ibkr", lambda: get_iv_ibkr(ticker, FORECAST_HORIZON)))
    attempts.extend([("yfinance", lambda: get_iv_yfinance(ticker, FORECAST_HORIZON, spot=price))] * 2)
    for i, (source, fetch) in enumerate(attempts):
        if i and source == attempts[i - 1][0]:
            time.sleep(1)
        try:
            iv, skew, chosen_expiry = fetch()
            if not positive(iv) or iv < 0.5:
                raise MarketDataUnavailable("No usable ATM IV")
            atm_iv, skew_25d, expiry = iv, skew if math.isfinite(skew) else 0.0, chosen_expiry
            iv_source = source
            iv_timestamp = datetime.now(timezone.utc).isoformat()
            if i:
                notes.append("IV_RETRY_OK")
            break
        except Exception as exc:
            reason = str(exc) if isinstance(exc, MarketDataUnavailable) else type(exc).__name__
            notes.append(f"IV_{source.upper()}:{reason}")
    if atm_iv is None:
        iv_timestamp = None
        notes.append("ATM_IV_UNAVAILABLE")

    garch_rv, persistence = None, 0.0
    try:
        if history is None:
            raise MarketDataUnavailable("Price history unavailable")
        rv, alpha_beta = gjr_garch_forecast(ticker, FORECAST_HORIZON, history=history)
        if not positive(rv):
            raise MarketDataUnavailable("GARCH forecast was invalid")
        garch_rv, persistence = rv, alpha_beta
    except Exception as exc:
        notes.append(f"GARCH_UNAVAILABLE:{exc if isinstance(exc, MarketDataUnavailable) else type(exc).__name__}")

    ivr, ivp = None, None
    if atm_iv is not None:
        try:
            if history is None:
                raise MarketDataUnavailable("Price history unavailable")
            rank, percentile = calculate_ivr_ivp(ticker, atm_iv, history=history)
            if not (valid_ivp(rank) and valid_ivp(percentile)):
                raise MarketDataUnavailable("Invalid rank or percentile")
            ivr, ivp = rank, percentile
        except Exception as exc:
            notes.append(f"IVP_UNAVAILABLE:{exc if isinstance(exc, MarketDataUnavailable) else type(exc).__name__}")

    momentum_score = 50.0
    iv_grade = iv_grade_from_ivp(ivp) if ivp is not None else "N/A"
    if atm_iv is not None and ivp is not None and positive(price):
        try:
            mom = momentum_buy_analysis(ticker, price, atm_iv, ivr, ivp, history=history)
            momentum_score = float(mom.get("momentum_score", 50.0))
        except Exception as exc:
            notes.append(f"MOM_UNAVAILABLE:{type(exc).__name__}")

    spread_iv_rv = net_edge = None
    signal = "NO_DATA"
    kelly_f = half_kelly = ou_mult = 0.0
    if positive(price) and atm_iv is not None and garch_rv is not None and math.isfinite(vix_baseline):
        spread_iv_rv = round(atm_iv - garch_rv, 2)
        net_edge = round(spread_iv_rv - vix_baseline, 2)
        signal = "SELL_VOL" if net_edge >= EDGE_SELL_THRESHOLD else "BUY_VOL" if net_edge <= EDGE_BUY_THRESHOLD else "NEUTRAL"
        kelly_f, half_kelly = compute_kelly(net_edge, atm_iv)
        ou_mult = compute_ou_multiplier(spread_iv_rv)
    final_size = round(half_kelly * ou_mult / 100, 4) * 100

    dte = get_days_to_earnings(ticker)
    earn_flag = (dte is not None and dte <= EARNINGS_BUFFER_DAYS)
    if earn_flag:
        notes.append(f"EARNINGS_IN_{dte}d")

    if skew_25d > 5:
        notes.append("put_heavy")
    elif skew_25d < -2:
        notes.append("call_heavy")

    # Expected move / breakeven math
    try:
        exp_dt = datetime.strptime(expiry, "%Y/%m/%d")
        dte_to_expiry = max(1, (exp_dt - datetime.now()).days)
    except Exception:
        dte_to_expiry = max(1, FORECAST_HORIZON)

    iv_decimal = max(0.0, (float(atm_iv) if atm_iv is not None else 0.0) / 100.0)
    expected_move_pct = iv_decimal * np.sqrt(dte_to_expiry / 365.0) * 100.0
    expected_move_dollar = price * expected_move_pct / 100.0

    straddle_cost_pct = iv_decimal * np.sqrt(dte_to_expiry / 365.0) * 0.8 * 100.0
    straddle_cost_dollar = price * straddle_cost_pct / 100.0
    breakeven_up = price + straddle_cost_dollar
    breakeven_down = price - straddle_cost_dollar

    return VolSignal(
        ticker=ticker, price=round(price, 2),
        atm_iv=round(float(atm_iv), 2) if atm_iv is not None and atm_iv > 0 else None,
        ivr=ivr,
        ivp=ivp,
        momentum_score=round(momentum_score, 1),
        iv_grade=iv_grade,
        expected_move_pct=round(float(expected_move_pct), 2),
        expected_move_dollar=round(float(expected_move_dollar), 2),
        straddle_cost_pct=round(float(straddle_cost_pct), 2),
        straddle_cost_dollar=round(float(straddle_cost_dollar), 2),
        breakeven_up=round(float(breakeven_up), 2),
        breakeven_down=round(float(breakeven_down), 2),
        garch_rv=garch_rv,
        spread_iv_rv=spread_iv_rv, vix_baseline=vix_baseline,
        net_edge=net_edge, signal=signal,
        kelly_f=kelly_f, half_kelly=half_kelly,
        ou_multiplier=ou_mult, final_size_pct=round(final_size, 2),
        skew_25d=skew_25d, days_to_earnings=dte,
        earnings_flag=earn_flag, expiry=expiry,
        persistence=persistence, iv_source=iv_source,
        iv_timestamp=iv_timestamp,
        timestamp=datetime.now(timezone.utc).isoformat(),
        notes=notes,
    )


def run_scanner(tickers: list, use_ibkr: bool = False) -> dict:
    vix_baseline = get_dynamic_vix_baseline()
    results = []
    for t in tickers:
        try:
            sig = build_signal(t.upper(), vix_baseline, use_ibkr)
            results.append(sig.to_dict())
        except Exception as e:
            results.append({"ticker": t, "signal": "NO_DATA", "error": str(e)})
    return {
        "signals": results,
        "vix_baseline": vix_baseline,
        "scanned_at": datetime.now(timezone.utc).isoformat(),
        "count": len(results),
    }


def garch_conditional_vol_series(ticker: str, tail_days: int = 30):
    """
    One GJR/GARCH fit; return last `tail_days` dates with annualized conditional vol %.
    IV line uses current ATM (flat history) — free data lacks ATM IV time series.
    """
    hist = yf_retry(lambda: yf.download(ticker, period="2y", interval="1d", progress=False))
    if hist.empty or len(hist) < 100:
        raise ValueError(f"Insufficient data for {ticker}")
    close = close_from_hist(hist)
    returns = 100 * close.pct_change().dropna()
    try:
        model = arch_model(returns, vol="Garch", p=1, o=1, q=1, dist="skewt", rescale=True)
        res = model.fit(disp="off", show_warning=False)
    except Exception:
        model = arch_model(returns, vol="Garch", p=1, q=1, rescale=True)
        res = model.fit(disp="off", show_warning=False)
    scale = res.scale if hasattr(res, "scale") else 1.0
    cond = res.conditional_volatility / scale
    ann = cond * np.sqrt(252)
    idx = returns.index
    ser = pd.Series(ann.values, index=idx)
    ser = ser.tail(tail_days)
    dates = [d.strftime("%Y-%m-%d") for d in ser.index]
    garch_vals = [round(float(v), 2) for v in ser.values]
    atm_iv, _, _ = get_iv_yfinance(ticker)
    iv_vals = [round(atm_iv, 2)] * len(dates)
    return {"dates": dates, "atm_iv": iv_vals, "garch_rv": garch_vals, "iv_note": "current"}


def _quarter_label(dt: pd.Timestamp) -> str:
    q = (dt.month - 1) // 3 + 1
    return f"{dt.year}-Q{q}"


def earnings_play_analysis(
    ticker: str,
    spot: float,
    atm_iv: float,
    skew_25d: float,
    dte: int = FORECAST_HORIZON,
) -> dict:
    """Directional earnings-play helper analytics."""
    dte = max(1, int(dte))
    iv_dec = max(0.0, float(atm_iv) / 100.0)
    implied_move_pct = iv_dec * np.sqrt(dte / 365.0) * 0.8 * 100.0
    straddle_cost = float(spot) * implied_move_pct / 100.0

    tk = yf.Ticker(ticker)
    hist = yf_retry(lambda: yf.download(ticker, period="3y", interval="1d", progress=False))
    close = close_from_hist(hist)
    if close.empty:
        raise ValueError("No price history for earnings analysis")

    # last 8 earnings events
    try:
        ed = tk.earnings_dates
        if ed is None or len(ed) == 0:
            earnings_dates = []
        else:
            if isinstance(ed, pd.DataFrame):
                idx = ed.index
            else:
                idx = pd.Index(ed)
            earnings_dates = sorted(pd.to_datetime(idx).tz_localize(None).to_pydatetime().tolist())
    except Exception:
        earnings_dates = []
    earnings_dates = earnings_dates[-8:]

    rows: list[dict] = []
    abs_moves: list[float] = []
    for dt in earnings_dates:
        ts = pd.Timestamp(dt).tz_localize(None)
        prev_series = close[close.index <= ts]
        next_series = close[close.index > ts]
        if prev_series.empty or next_series.empty:
            continue
        pre = float(prev_series.iloc[-1])
        post = float(next_series.iloc[0])
        mv = (post - pre) / pre * 100.0
        abs_moves.append(abs(mv))
        rows.append(
            {
                "quarter": _quarter_label(ts),
                "actual_move_pct": round(mv, 2),
                "direction": "UP" if mv >= 0 else "DOWN",
            }
        )

    total = len(abs_moves)
    avg_move = float(np.mean(abs_moves)) if total else 0.0
    max_move = float(np.max(abs_moves)) if total else 0.0
    beat_count = int(sum(1 for m in abs_moves if m > implied_move_pct))

    if total and avg_move > implied_move_pct * 1.2:
        edge_assessment = "Options historically cheap for earnings"
    elif total and implied_move_pct > avg_move * 1.2:
        edge_assessment = "Options historically expensive"
    else:
        edge_assessment = "Options roughly fair vs historical earnings moves"

    # direction bias: historical base rate weighted more than short-term momentum
    up_count = sum(1 for r in rows if float(r.get("actual_move_pct", 0)) > 0)
    down_count = sum(1 for r in rows if float(r.get("actual_move_pct", 0)) < 0)
    total_dir = up_count + down_count
    base_rate_bullish = (up_count / total_dir * 100.0) if total_dir > 0 else 50.0

    if base_rate_bullish >= 50 and skew_25d < -2:
        directional_bias = f"Bullish bias (base rate {base_rate_bullish:.0f}% up)"
    elif base_rate_bullish < 50 and skew_25d > 2:
        directional_bias = f"Bearish bias (base rate {100 - base_rate_bullish:.0f}% down)"
    elif base_rate_bullish < 40:
        directional_bias = f"Bearish base rate ({100 - base_rate_bullish:.0f}% historically down)"
    elif base_rate_bullish > 60:
        directional_bias = f"Bullish base rate ({base_rate_bullish:.0f}% historically up)"
    else:
        directional_bias = "No clear bias — mixed signals"

    skew_bullish = skew_25d < -2
    skew_bearish = skew_25d > 2
    hist_bullish = base_rate_bullish >= 50
    hist_bearish = base_rate_bullish < 50
    skew_history_conflict = (skew_bullish and hist_bearish) or (skew_bearish and hist_bullish)

    bull_target = round(spot * (1 + implied_move_pct / 100.0 * 1.2) / 5.0) * 5.0
    bear_target = round(spot * (1 - implied_move_pct / 100.0 * 1.2) / 5.0) * 5.0

    return {
        "ticker": ticker,
        "implied_move_pct": round(implied_move_pct, 2),
        "implied_move_dollar": round(straddle_cost, 2),
        "historical_rows": rows[-6:],
        "avg_historical_move_pct": round(avg_move, 2),
        "max_historical_move_pct": round(max_move, 2),
        "beat_count": beat_count,
        "total_count": total,
        "edge_assessment": edge_assessment,
        "directional_bias": directional_bias,
        "up_count": up_count,
        "down_count": down_count,
        "base_rate_bullish_pct": round(base_rate_bullish, 1),
        "skew_history_conflict": skew_history_conflict,
        "skew_history_conflict_note": (
            "Market positioning bullish but historical base rate bearish — higher uncertainty"
            if skew_history_conflict
            else ""
        ),
        "otm_call_target": round(bull_target, 2),
        "otm_put_target": round(bear_target, 2),
    }


def _append_momentum_history(ticker: str, payload: dict) -> None:
    if not MOMENTUM_HISTORY_PATH:
        return
    p = Path(MOMENTUM_HISTORY_PATH)
    p.parent.mkdir(parents=True, exist_ok=True)
    try:
        if p.exists():
            data = json.loads(p.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                data = {}
        else:
            data = {}
    except Exception:
        data = {}
    sym = ticker.upper()
    arr = data.get(sym, [])
    if not isinstance(arr, list):
        arr = []
    arr.append(payload)
    data[sym] = arr[-50:]
    p.write_text(json.dumps(data, indent=2), encoding="utf-8")


def momentum_buy_analysis(
    ticker: str, price: float, atm_iv: float, ivr: Optional[float], ivp: Optional[float],
    persist: bool = True, *, history=None,
) -> dict:
    if not (positive(atm_iv) and valid_ivp(ivr) and valid_ivp(ivp)):
        reason = "ATM IV unavailable" if not positive(atm_iv) else "IV percentile unavailable"
        out = {
            "ticker": ticker,
            "iv_grade": "?",
            "iv_color": "gray",
            "iv_advice": f"{reason} for this ticker now.",
            "momentum_score": 50.0,
            "direction": "NEUTRAL — no clear momentum",
            "rsi": 50.0,
            "mom_5d": 0.0,
            "mom_20d": 0.0,
            "macd_hist": 0.0,
            "macd_cross": "bearish",
            "vol_ratio": 1.0,
            "iv_score": 0.0,
            "entry_score": 30.0,
            "entry_rating": "Avoid ❌",
            "strategy_suggestion": f"Data incomplete — {reason}.",
            "strategy_color": "gray",
            "straddle_note": "",
            "recommended_dte": 30,
            "call_strike": float(round(price * 1.05 / 5) * 5),
            "put_strike": float(round(price * 0.95 / 5) * 5),
            "strike_note": "Data incomplete — no directional options setup",
            "option_cost_pct": 0.0,
            "option_cost_dollar": 0.0,
        }
        return out

    # 1) IV affordability (IVP bands)
    iv_grade = iv_grade_from_ivp(ivp)
    if iv_grade.startswith("A"):
        iv_color = "teal"
        iv_advice = "Good time to buy options. IV historically low."
    elif iv_grade.startswith("B"):
        iv_color = "yellow"
        iv_advice = "Acceptable. Not cheap but not expensive."
    elif iv_grade.startswith("C"):
        iv_color = "orange"
        iv_advice = "Paying above-average premium. Reduce size or wait."
    else:
        iv_color = "red"
        iv_advice = "IV in top 30% historically. Avoid buying unless strong catalyst."

    hist = load_price_history(ticker).tail(66) if history is None else history.tail(66)
    close = close_from_hist(hist)
    if isinstance(hist.columns, pd.MultiIndex):
        vol = hist["Volume"]
        if isinstance(vol, pd.DataFrame):
            volume = vol.iloc[:, 0].dropna()
        else:
            volume = vol.dropna()
    else:
        volume = hist["Volume"].dropna()
    if close.empty or len(close) < 30:
        raise ValueError("Insufficient history for momentum analysis")

    # RSI(14)
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(14).mean()
    loss = (-delta.clip(upper=0)).rolling(14).mean()
    rs = gain / loss.replace(0, np.nan)
    rsi = 100 - (100 / (1 + rs))
    current_rsi = float(rsi.iloc[-1]) if not pd.isna(rsi.iloc[-1]) else 50.0

    # Price momentum
    mom_5d = float((close.iloc[-1] / close.iloc[-6] - 1) * 100) if len(close) >= 6 else 0.0
    mom_20d = float((close.iloc[-1] / close.iloc[-21] - 1) * 100) if len(close) >= 21 else 0.0

    # MACD
    ema12 = close.ewm(span=12).mean()
    ema26 = close.ewm(span=26).mean()
    macd_line = ema12 - ema26
    signal_line = macd_line.ewm(span=9).mean()
    macd_hist = float((macd_line - signal_line).iloc[-1])
    macd_cross = "bullish" if macd_hist > 0 else "bearish"

    # Volume ratio: project partial-day volume to full-day before compare.
    vol_ratio = 1.0
    try:
        vol_series = volume
        if len(vol_series) >= 20:
            avg_volume_20d = float(vol_series.tail(20).mean())
            today_volume = float(vol_series.iloc[-1])
            now_et = datetime.now(ZoneInfo("America/New_York"))
            market_open = now_et.replace(hour=9, minute=30, second=0, microsecond=0)
            market_close = now_et.replace(hour=16, minute=0, second=0, microsecond=0)
            if now_et <= market_open or now_et >= market_close:
                elapsed_fraction = 1.0
            else:
                elapsed_fraction = (now_et - market_open).total_seconds() / (
                    market_close - market_open
                ).total_seconds()
                elapsed_fraction = max(0.1, min(1.0, elapsed_fraction))
            projected_full_day = today_volume / elapsed_fraction
            if avg_volume_20d > 0:
                vol_ratio = float(projected_full_day / avg_volume_20d)
    except Exception:
        vol_ratio = 1.0

    # 3) directional score
    score = 50.0
    if 55 <= current_rsi <= 70:
        score += 15
    elif 70 < current_rsi <= 75:
        score += 5
    elif current_rsi > 75:
        score -= 10
    elif 45 <= current_rsi < 55:
        score += 0
    elif 35 <= current_rsi < 45:
        score -= 10
    elif current_rsi < 35:
        score -= 15

    if mom_5d > 3:
        score += 10
    elif mom_5d > 0:
        score += 5
    elif mom_5d < -3:
        score -= 10
    elif mom_5d < 0:
        score -= 5

    if macd_cross == "bullish":
        score += 10
    else:
        score -= 10

    if vol_ratio > 1.5:
        score += 10
    elif vol_ratio < 0.7:
        score -= 5

    score = max(0.0, min(100.0, score))
    if score >= 65:
        direction = "CALL"
    elif score <= 35:
        direction = "PUT"
    else:
        direction = "NEUTRAL — no clear momentum"

    # 4) entry score
    iv_score = max(0.0, 100.0 - ivr)
    entry_score = (score * 0.6) + (iv_score * 0.4)
    if entry_score >= 70:
        entry_rating = "Strong entry ✅"
    elif entry_score >= 55:
        entry_rating = "Okay entry ⚡"
    elif entry_score >= 40:
        entry_rating = "Weak entry ⚠️"
    else:
        entry_rating = "Avoid ❌"

    # 5) strikes and dte
    if ivr < 30:
        recommended_dte = 21
    elif ivr < 50:
        recommended_dte = 30
    elif ivr < 70:
        recommended_dte = 45
    else:
        recommended_dte = 60

    grade_letter = (iv_grade or "D").strip()[:1].upper()
    if grade_letter in {"A", "B"}:
        call_strike = round(price * 1.02 / 5) * 5
        put_strike = round(price * 0.98 / 5) * 5
        strike_note = "Near ATM — IV cheap, prioritize delta"
    else:
        call_strike = round(price * 1.05 / 5) * 5
        put_strike = round(price * 0.95 / 5) * 5
        strike_note = "Further OTM — IV elevated, reduce premium cost"

    option_cost_pct = atm_iv * np.sqrt(recommended_dte / 365.0) * 0.5
    option_cost_dollar = price * option_cost_pct / 100.0

    # 6) combined IV + direction interpretation
    grade_letter = (iv_grade or "D").strip()[:1].upper()
    dir_key = "CALL" if direction.startswith("CALL") else "PUT" if direction.startswith("PUT") else "NEUTRAL"
    straddle_note = ""
    if grade_letter in {"A", "B"}:
        if dir_key == "CALL":
            strategy = "CALL BUY — cheap IV + bullish momentum. Best setup."
            strategy_color = "teal"
        elif dir_key == "PUT":
            strategy = "PUT BUY — cheap IV + bearish momentum. Best setup."
            strategy_color = "red"
        else:
            strategy = "STRADDLE — IV cheap but direction unclear. Buy both sides."
            strategy_color = "yellow"
            straddle_note = (
                f"Buy ATM call + put. Cost ≈ ${option_cost_dollar * 2:.2f}/share. "
                "Ideal if earnings or catalyst within 21 days."
            )
    elif grade_letter == "C":
        if dir_key in {"CALL", "PUT"}:
            strategy = f"{dir_key} BUY — momentum clear but IV elevated. Reduce size."
            strategy_color = "orange"
        else:
            strategy = "WAIT — IV elevated and no clear direction. Skip."
            strategy_color = "gray"
    else:
        strategy = "AVOID — IV too expensive for buying. Wait for cooldown."
        strategy_color = "red"

    if dir_key == "NEUTRAL" and grade_letter in {"A", "B"}:
        entry_rating = "Straddle setup ⚡"

    out = {
        "ticker": ticker,
        "iv_grade": iv_grade,
        "iv_color": iv_color,
        "iv_advice": iv_advice,
        "momentum_score": round(score, 1),
        "direction": direction,
        "rsi": round(current_rsi, 1),
        "mom_5d": round(mom_5d, 2),
        "mom_20d": round(mom_20d, 2),
        "macd_hist": round(macd_hist, 4),
        "macd_cross": macd_cross,
        "vol_ratio": round(vol_ratio, 2),
        "iv_score": round(iv_score, 1),
        "entry_score": round(entry_score, 1),
        "entry_rating": entry_rating,
        "strategy_suggestion": strategy,
        "strategy_color": strategy_color,
        "straddle_note": straddle_note,
        "recommended_dte": int(recommended_dte),
        "call_strike": float(call_strike),
        "put_strike": float(put_strike),
        "strike_note": strike_note,
        "option_cost_pct": round(float(option_cost_pct), 2),
        "option_cost_dollar": round(float(option_cost_dollar), 2),
    }
    if persist:
        _append_momentum_history(
            ticker,
            {
                "timestamp": datetime.now().isoformat(),
                "entry_score": out["entry_score"],
                "momentum_score": out["momentum_score"],
                "iv_score": out["iv_score"],
                "direction": out["direction"],
                "rsi": out["rsi"],
                "mom_5d": out["mom_5d"],
                "ivp": ivp,
                "volume_ratio": out["vol_ratio"],
            },
        )
    return out
