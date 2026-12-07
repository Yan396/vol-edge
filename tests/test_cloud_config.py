import io
import json
import os
import unittest
from datetime import datetime
from unittest.mock import patch

from scripts import resolve_cloud_config as config


class CloudConfigTests(unittest.TestCase):
    def test_html_response_fails_closed(self):
        with patch.object(config, "urlopen", return_value=io.BytesIO(b"<!DOCTYPE html>")):
            with self.assertRaisesRegex(RuntimeError, "refusing"):
                config.read_json("https://example.test/api/config", required=True)

    def test_network_error_fails_closed(self):
        with patch.object(config, "urlopen", side_effect=OSError("offline")):
            with self.assertRaises(RuntimeError):
                config.read_json("https://example.test/api/config", required=True)

    def test_empty_cloud_list_does_not_fall_back(self):
        with patch.dict(os.environ, {"VOL_EDGE_CLOUD_CONFIG_URL": "https://example.test/config"}), patch.object(config, "read_json", return_value={"tickers": []}):
            with self.assertRaisesRegex(RuntimeError, "no valid watchlist"):
                config.main()

    def test_preserves_cloud_tickers_and_revision(self):
        output = {}
        cloud = {"tickers": ["GOOG", "MU"], "revision": 2, "settings": {"alert_mode": True}}
        with patch.dict(os.environ, {"VOL_EDGE_CLOUD_CONFIG_URL": "https://example.test/config"}), patch.object(config, "read_json", side_effect=[cloud, {}]), patch.object(config, "write_output", side_effect=output.__setitem__):
            config.main()
        self.assertEqual(output["tickers"], "GOOG,MU")
        self.assertEqual(output["cloud_revision"], "2")

    def test_optional_manifest_failure_is_tolerated(self):
        with patch.object(config, "urlopen", side_effect=OSError("offline")):
            self.assertEqual(config.read_json("https://example.test/manifest"), {})

    def test_opening_scan_ignores_alert_switch(self):
        output = {}
        cloud = {"tickers": ["MU"], "revision": 2, "settings": {"alert_mode": False, "iv_a_push_enabled": False}}
        with patch.dict(os.environ, {"VOL_EDGE_CLOUD_CONFIG_URL": "https://example.test/config", "VOL_EDGE_FORCE_SCAN": "false"}), patch.object(config, "read_json", side_effect=[cloud, {"cloud_revision": 2}]), patch.object(config, "write_output", side_effect=output.__setitem__), patch.object(config, "scan_due", return_value=(True, "snapshot_due")):
            config.main()
        self.assertEqual(output["scan_required"], "true")
        self.assertEqual(output["alert_mode"], "false")

    def test_previous_session_and_preopen_scans_do_not_delay_opening(self):
        now = datetime.fromisoformat("2026-12-07T14:32:00+00:00")
        for stamp in ("2026-12-04T21:00:00Z", "2026-12-07T14:25:00Z", "not-a-date"):
            with self.subTest(stamp=stamp):
                self.assertTrue(config.scan_due({"scanned_at": stamp}, False, False, now)[0])

    def test_recent_scan_deduplicated_and_stale_scan_retried(self):
        now = datetime.fromisoformat("2026-12-07T15:00:00+00:00")
        self.assertFalse(config.scan_due({"scanned_at": "2026-12-07T14:50:00Z"}, False, False, now)[0])
        self.assertTrue(config.scan_due({"scanned_at": "2026-12-07T14:40:00Z"}, False, False, now)[0])
        self.assertTrue(config.scan_due({"scanned_at": "2026-12-07T14:50:00Z"}, True, False, now)[0])

    def test_actual_market_clock_in_winter_and_summer(self):
        for stamp, expected in (("2026-12-07T14:29:00+00:00", False), ("2026-12-07T14:32:00+00:00", True), ("2026-07-06T13:32:00+00:00", True), ("2026-12-06T15:00:00+00:00", False), ("2026-12-07T22:00:00+00:00", False)):
            with self.subTest(stamp=stamp):
                self.assertEqual(config.scan_due({}, True, False, datetime.fromisoformat(stamp))[0], expected)
        self.assertTrue(config.scan_due({}, False, True, datetime.fromisoformat("2026-12-06T15:00:00+00:00"))[0])


if __name__ == "__main__":
    unittest.main()
