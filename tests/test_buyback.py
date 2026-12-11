from datetime import datetime
import unittest
from unittest.mock import Mock
from zoneinfo import ZoneInfo

from scripts.send_priority_alerts import deliver


class BuybackTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 7, 10, tzinfo=ZoneInfo("America/New_York"))
        self.sent = {"sell-seen|MSFT"}
        self.positions = {}
        self.post = Mock()
        self.post.return_value.json.return_value = {"code": 0}
        self.row = dict(ticker="MSFT", signal="SELL_VOL", expiry="2026-12-09", price=101,
                        atm_iv=30, garch_rv=20, net_edge=5, straddle_cost_dollar=4, iv_grade="A", ivp=20)

    def scan(self, rows, quote, regular=True):
        return deliver(dict(signals=rows, market_open=regular), self.sent, "mock", "user",
                       quote, self.post, self.positions, self.now)

    def enter(self, regular=True):
        self.assertEqual(self.scan([self.row], lambda row: (100, 4), regular), 1)

    def test_threshold_original_contract_after_signal_exits_and_deduplication(self):
        self.enter()
        def above_target(row, strike):
            self.assertEqual((row["ticker"], row["expiry"], strike), ("MSFT", "2026-12-09", 100))
            return strike, 3.01
        self.assertEqual(self.scan([dict(self.row, signal="NEUTRAL", price=109)], above_target), 0)
        self.assertEqual(self.scan([], lambda row, strike: (strike, 3)), 1)
        msg = self.post.call_args.kwargs["json"]["content"]["text"]
        self.assertIn('考虑买回', msg)
        self.assertIn('25.0%', msg)
        self.assertIn('$100', msg)
        self.assertEqual(self.scan([], lambda *_: (100, 2)), 0)

    def test_missing_quote_wrong_strike_and_delivery_retry(self):
        self.enter()
        for quote in (None, (101, 2.5)):
            self.assertEqual(self.scan([], lambda *_: quote), 0)
            self.assertEqual(len(self.positions), 1)
        self.post.return_value.json.return_value = {"code": 1}
        with self.assertRaises(RuntimeError):
            self.scan([], lambda *_: (100, 2))
        self.assertEqual(len(self.positions), 1)
        self.post.return_value.json.return_value = {"code": 0}
        self.assertEqual(self.scan([], lambda *_: (100, 2)), 1)

    def test_after_hours_and_expired(self):
        self.enter(regular=False)
        self.assertFalse(self.positions)
        self.scan([dict(self.row, signal="NEUTRAL")], Mock())
        self.enter()
        self.assertEqual(self.scan([], None, regular=False), 0)
        self.now = self.now.replace(day=10)
        self.assertEqual(self.scan([], None), 0)
        self.assertFalse(self.positions)

    def test_buy_and_existing_sell_baseline(self):
        self.sent.clear()
        self.assertEqual(self.scan([self.row], None), 0)
        self.assertFalse(self.positions)
        buy = dict(self.row, signal="BUY_VOL")
        self.assertEqual(self.scan([buy], lambda _: (100, 4)), 1)
        self.assertEqual(self.scan([buy], None), 0)
        self.assertFalse(self.positions)
