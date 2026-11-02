import io
import json
import os
import unittest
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


if __name__ == "__main__":
    unittest.main()
