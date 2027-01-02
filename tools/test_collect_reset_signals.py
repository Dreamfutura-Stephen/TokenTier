import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import collect_reset_signals as relay

NOW = 1800000000
POST = {"provider": "codex", "id": "987", "author": "thsottiaux", "published": NOW - 300,
        "kind": "reset", "stage": "preview"}
FREE = {**POST, "source": "https://tokenusage.dev/resets"}
OK = {"codex": "ok", "gemini": "ok", "codexReset": "ok"}


class RelayTest(unittest.TestCase):
    @patch("collect_reset_signals.x.collect")
    @patch("collect_reset_signals.collect_free")
    def test_no_paid_calls_by_default_even_if_a_token_exists(self, free, paid):
        free.return_value = ([FREE], OK.copy(), set())
        result = relay.collect(NOW, {}, token="do-not-use")
        paid.assert_not_called()
        self.assertEqual(result["entries"], [FREE])
        self.assertIn("Data: tokenusage.dev", result["credit"])
        self.assertEqual(result["status"], "ok")
        self.assertNotIn("do-not-use", json.dumps(result))

    def test_same_post_prefers_verified_timing_or_completed_event(self):
        schedule = {**POST, "source": "https://codexreset.ai/", "startsAt": NOW + 900}
        hint = {**FREE, "stage": "hint", "author": ""}
        done = {**POST, "stage": "reported"}
        self.assertEqual(relay.combine([schedule, FREE, hint, POST]), [schedule])
        self.assertEqual(relay.combine([done, schedule, FREE]), [done])
        voucher = {**FREE, "kind": "voucher"}
        self.assertEqual(relay.combine([POST, voucher]), [voucher])
        self.assertEqual(relay.combine([POST, hint]), [POST])

    @patch("collect_reset_signals.collect_free")
    def test_independent_failure_and_withdrawal(self, free):
        prior = {"entries": [FREE], "sinceId": "122"}
        free.return_value = ([], {**OK, "gemini": "unavailable"}, set())
        result = relay.collect(NOW, prior)
        self.assertEqual(result["entries"], [])
        self.assertNotIn("sinceId", result)
        self.assertEqual(result["status"], "partial")
        free.return_value = ([], dict.fromkeys(OK, "unavailable"), set())
        self.assertEqual(relay.collect(NOW, prior)["status"], "unavailable")

    @patch("collect_reset_signals.x.collect")
    @patch("collect_reset_signals.collect_free")
    def test_cursor_retains_only_fresh_direct_posts(self, free, paid):
        free.side_effect = lambda _: ([], OK.copy(), set())
        previous = {"sinceId": "100", "entries": [
            {**POST, "raw": "never copy"}, FREE, {**POST, "id": "2", "published": NOW - 86400}]}
        paid.return_value = {"entries": [], "status": "ok", "sinceId": "102"}
        result = relay.collect(NOW, previous, True, "fake")
        paid.assert_called_once_with("fake", NOW, "100")
        self.assertEqual(result["entries"], [POST])
        self.assertEqual(result["sinceId"], "102")
        paid.return_value = {"entries": [], "status": "partial"}
        self.assertEqual(relay.collect(NOW, previous, True, "fake")["sinceId"], "100")
        paid.return_value = {"entries": [], "status": "limited"}
        limited = relay.collect(NOW, previous, True, "fake")
        self.assertEqual(limited["sources"]["x"], "limited")
        self.assertEqual(limited["status"], "partial")
        self.assertNotIn("sinceId", limited)

    @patch("collect_reset_signals.x.collect")
    @patch("collect_reset_signals.collect_free")
    def test_expired_or_withdrawn_post_overrides_direct_x(self, free, paid):
        free.return_value = ([], OK.copy(), {POST["id"]})
        paid.return_value = {"entries": [POST], "status": "ok", "sinceId": "987"}
        result = relay.collect(NOW, {"sinceId": "986", "entries": [POST]}, True, "fake")
        self.assertEqual(result["entries"], [])

    def test_stale_or_invalid_checkpoint_resets_the_window(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "prior.json"
            self.assertEqual(relay.previous_snapshot(path, NOW), {})
            path.write_text("bad json")
            self.assertEqual(relay.previous_snapshot(path, NOW), {})
            path.write_text(json.dumps({"checked": NOW, "entries": []}))
            self.assertTrue(relay.previous_snapshot(path, NOW))
            self.assertEqual(relay.previous_snapshot(path, NOW + 10801), {})
