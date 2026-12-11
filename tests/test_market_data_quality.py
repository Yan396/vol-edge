from contextlib import ExitStack
from datetime import datetime, timedelta
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from backend import main, scanner


class DataQualityTest(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(27)
        self.hist = pd.DataFrame({"Close": 100 * np.exp(rng.normal(0, 0.02, 240).cumsum()),
                                  "Volume": np.full(240, 1000)})

    def test_option_chain_skips_invalid_atm_and_tries_next_expiration(self):
        today = datetime.now(ZoneInfo("America/New_York")).date()
        exps = [(today + timedelta(days=offset)).isoformat() for offset in (12, 15)]

        def chain(atm, nearby):
            rows = pd.DataFrame({"strike": [100, 101], "bid": [0, 2] if atm == 0 else [2, 2],
                                 "ask": [0, 2.5] if atm == 0 else [2.5, 2.5],
                                 "impliedVolatility": [atm, nearby]})
            return SimpleNamespace(calls=rows, puts=rows, underlying={"regularMarketPrice": 100})

        tick = Mock(options=exps)
        tick.option_chain.side_effect = [chain(0, 0.00001), chain(0, .31)]
        with patch.object(scanner.yf, "Ticker", return_value=tick):
            self.assertEqual(scanner.get_iv_yfinance("ASTS"), (31.0, 0.0, exps[1].replace("-", "/")))
        self.assertEqual([c.args[0] for c in tick.option_chain.call_args_list], exps)

    def test_missing_iv_never_calls_disabled_broker_or_calculates_edge(self):
        with ExitStack() as stack:
            for key, value in (("load_price_history", self.hist), ("get_last_price", 100),
                               ("get_days_to_earnings", None), ("gjr_garch_forecast", (40, .9))):
                stack.enter_context(patch.object(scanner, key, return_value=value))
            yahoo = stack.enter_context(patch.object(scanner, "get_iv_yfinance", return_value=(0, 0, "2026/12/23")))
            broker = stack.enter_context(patch.object(scanner, "get_iv_ibkr"))
            rank = stack.enter_context(patch.object(scanner, "calculate_ivr_ivp"))
            stack.enter_context(patch.object(scanner.time, "sleep"))
            out = scanner.build_signal("SNDK", 5.49)
            self.assertEqual(yahoo.call_count, 2)
            broker.assert_not_called()
            rank.assert_not_called()
        self.assertEqual((out.atm_iv, out.ivp, out.net_edge, out.signal, out.iv_grade),
                         (None, None, None, "NO_DATA", "N/A"))
        self.assertIsNone(out.iv_timestamp)
        self.assertNotIn("IV_RETRY_OK", out.notes)

    def test_missing_rank_does_not_block_valid_edge_or_create_a_grade(self):
        with ExitStack() as stack:
            for key, value in (("load_price_history", self.hist), ("get_last_price", 100),
                               ("get_days_to_earnings", None), ("get_iv_yfinance", (30, 0, "2026/12/23")),
                               ("gjr_garch_forecast", (45, .9))):
                stack.enter_context(patch.object(scanner, key, return_value=value))
            stack.enter_context(patch.object(scanner, "calculate_ivr_ivp", side_effect=ValueError))
            row = scanner.build_signal("QQQ", 5).to_dict()
        self.assertEqual((row["signal"], row["net_edge"], row["ivp"], row["iv_grade"]),
                         ("BUY_VOL", -20, None, "N/A"))
        with patch.object(main.requests, "post") as post:
            main._push_feishu_iv_a({"signals": [dict(row, iv_grade="A — Cheap"),
                                                dict(row, signal="NO_DATA", ivp=20, iv_grade="A — Cheap")]}, "mock")
            post.assert_not_called()
            main._push_feishu_iv_a({"signals": [dict(row, ivp=0.0, iv_grade="A — Cheap")]}, "mock")
            post.assert_called_once()

    def test_forecast_failure_falls_back_to_simple_model(self):
        broken = Mock(convergence_flag=0)
        broken.forecast.side_effect = ValueError
        valid = Mock(convergence_flag=0, params={"alpha[1]": .1, "beta[1]": .8}, scale=1)
        valid.forecast.return_value.variance.values = np.array([[4., 4.]])
        first, second = Mock(), Mock()
        first.fit.return_value, second.fit.return_value = broken, valid
        with patch.object(scanner, "arch_model", side_effect=[first, second]) as model:
            self.assertEqual(scanner.gjr_garch_forecast("ASTS", 2, history=self.hist), (31.75, .9))
            self.assertEqual([c.kwargs["o"] for c in model.call_args_list], [1, 0])

    def test_short_history_is_not_zero_percentile(self):
        with self.assertRaises(scanner.MarketDataUnavailable):
            scanner.calculate_ivr_ivp("ASTS", 30, history=self.hist.head(25))


if __name__ == "__main__":
    unittest.main()
