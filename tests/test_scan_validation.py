import unittest
from scripts.scan_validation import grade_a, usable_signal, validate_scan


class ScanValidationTests(unittest.TestCase):
    def test_bad_quotes_cannot_be_published_as_new_data(self):
        for row in ({"ticker": "MU", "signal": "NO_DATA"}, {"ticker": "MU", "price": 0, "atm_iv": 20}, {"ticker": "MU", "price": float('nan'), "atm_iv": 20}):
            with self.subTest(row=row), self.assertRaisesRegex(RuntimeError, "No valid market data"):
                validate_scan({"signals": [row]}, ["MU"])

    def test_partial_data_and_watchlist_integrity(self):
        rows = [{"ticker": "MU", "price": 100, "atm_iv": 20, "garch_rv": 30, "net_edge": -15,
                 "signal": "BUY_VOL"}, {"ticker": "AMD", "signal": "NO_DATA"}]
        self.assertEqual(validate_scan({"signals": rows}, ["MU", "AMD"]), 1)
        with self.assertRaisesRegex(RuntimeError, "incomplete"):
            validate_scan({"signals": rows}, ["MU"])

    def test_edge_requires_volatility_inputs_but_grade_also_needs_ivp(self):
        row = dict(price=100, atm_iv=20, garch_rv=30, signal="BUY_VOL", net_edge=-15, iv_grade="A — Cheap")
        self.assertTrue(usable_signal(row))
        self.assertFalse(grade_a(row))
        self.assertTrue(grade_a(dict(row, ivp=0.0)))
        self.assertFalse(grade_a(dict(row, ivp=31)))
        for patch in ({"atm_iv": None}, {"garch_rv": 0}, {"signal": "NO_DATA"}, {"net_edge": float("inf")}):
            self.assertFalse(grade_a(dict(row, ivp=10.0, **patch)))
