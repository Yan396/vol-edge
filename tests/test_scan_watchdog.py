import io
import os
import unittest
from datetime import datetime
from unittest.mock import patch
from scripts import scan_watchdog as watchdog


class WatchdogTests(unittest.TestCase):
    now = datetime.fromisoformat('2026-12-07T15:00:00+00:00')

    def test_stale_current_session_and_dst(self):
        self.assertFalse(watchdog.recovery_due({'scanned_at': '2026-12-07T14:50:00Z'}, self.now))
        self.assertTrue(watchdog.recovery_due({'scanned_at': '2026-12-07T14:40:00Z'}, self.now))
        self.assertTrue(watchdog.recovery_due({'scanned_at': '2026-07-03T20:00:00Z'}, datetime.fromisoformat('2026-07-06T13:34:00+00:00')))
        self.assertFalse(watchdog.recovery_due({}, datetime.fromisoformat('2026-12-06T15:00:00+00:00')))

    def test_recent_data_never_calls_github(self):
        with patch.object(watchdog, 'read_json', return_value={'scanned_at': '2026-12-07T14:50:00Z'}) as read:
            self.assertEqual(watchdog.run(self.now), 'snapshot_recent')
            self.assertEqual(read.call_count, 1)

    def test_running_scan_is_not_duplicated(self):
        active = {'workflow_runs': [{'id': 1, 'head_branch': 'main', 'status': 'in_progress', 'created_at': '2026-12-07T14:58:00Z'}]}
        with patch.dict(os.environ, {'GITHUB_TOKEN': 'test-only'}), patch.object(watchdog, 'read_json', side_effect=[{}, active, {'jobs': [{'name': 'build', 'status': 'in_progress'}]}]), patch.object(watchdog, 'urlopen') as send:
            self.assertEqual(watchdog.run(self.now), 'scan_already_running')
            send.assert_not_called()

    def test_idle_due_scanner_dispatched_once(self):
        for status in (200, 204):
            with self.subTest(status=status):
                response = io.BytesIO(b'')
                response.status = status
                with patch.dict(os.environ, {'GITHUB_TOKEN': 'test-only'}), patch.object(watchdog, 'read_json', side_effect=[{}, {'workflow_runs': []}]), patch.object(watchdog, 'urlopen', return_value=response) as send:
                    self.assertEqual(watchdog.run(self.now), 'recovery_dispatched')
                    self.assertEqual(send.call_count, 1)
                    self.assertEqual(send.call_args.args[0].method, 'POST')
                    self.assertEqual(send.call_args.args[0].data, b'{"ref": "main"}')
