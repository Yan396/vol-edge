import unittest
from scripts.scan_validation import validate_scan


class ScanValidationTests(unittest.TestCase):
    def test_bad_quotes_cannot_be_published_as_new_data(self):
        for row in ({"ticker": "MU", "signal": "NO_DATA"}, {"ticker": "MU", "price": 0, "atm_iv": 20}, {"ticker": "MU", "price": float('nan'), "atm_iv": 20}):
            with self.subTest(row=row), self.assertRaisesRegex(RuntimeError, "No valid market data"):
                validate_scan({"signals": [row]}, ["MU"])

    def test_partial_data_and_watchlist_integrity(self):
        rows = [{"ticker": "MU", "price": 100, "atm_iv": 20, "signal": "BUY_VOL"}, {"ticker": "AMD", "signal": "NO_DATA"}]
        self.assertEqual(validate_scan({"signals": rows}, ["MU", "AMD"]), 1)
        with self.assertRaisesRegex(RuntimeError, "incomplete"):
            validate_scan({"signals": rows}, ["MU"])
