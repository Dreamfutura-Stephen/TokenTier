import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import reset_signals as signals


NOW = 1798761600  # 2027-01-01 00:00:00 UTC
TIBO, VARUN, ANSHUL = signals.AUTHORS


def post(text, author=TIBO, **updates):
    return {"author_id": author, "id": "2109812360596865224", "text": text,
            "created_at": "2026-12-31T23:59:00.000Z", **updates}


class SignalsTest(unittest.TestCase):
    def test_announcements(self):
        for author, text in [
            (TIBO, "Global reset landing by EOD PST time. Enjoy"),
            (TIBO, "Your Codex and ChatGPT Work reset will land at 6pm PST."),
            (TIBO, "Codex limits changed. After the last reset I scheduled another one. See you tomorrow."),
            (VARUN, "Antigravity cache improvements should help quotas. Will issue a reset once live."),
            (VARUN, "Resetting Gemini quota on Antigravity for the holidays."),
            (VARUN, "Gemini is overloaded on Antigravity. We will be resetting rate limits once resolved."),
            (ANSHUL, "We are also resetting everyone’s weekly Gemini quotas. The UI didn't change."),
        ]:
            with self.subTest(text=text):
                entry = signals.extract(post(text, author), NOW)
                provider, handle = signals.AUTHORS[author]
                self.assertEqual(entry, {"provider": provider, "author": handle,
                                         "published": NOW - 60, "id": "2109812360596865224"})

    def test_reject_chatter_and_untrusted_posts(self):
        for text in [
            "When are we resetting Codex limits?",
            "Codex quotas will reset every seven days.",
            "Your Codex quota will not reset tomorrow.",
            "Codex quota reset tomorrow cancelled.",
            "We might be resetting your Codex limits.",
            "Codex quota reset was yesterday.",
            "We are resetting your Codex API limits.",
            "Codex usage dashboard improvements are live!",
            "Resetting Gemini quota tomorrow.",
        ]:
            with self.subTest(text=text):
                self.assertIsNone(signals.extract(post(text), NOW))
        for fields in [
            {"author_id": "1234"}, {"id": "12/extra"},
            {"created_at": "2026-12-31T00:00:00Z"}, {"created_at": "2027-01-01T00:00:01Z"},
            {"created_at": "invalid"}, {"referenced_tweets": [{"type": "retweeted"}]},
            {"note_tweet": {"text": "No Codex reset tomorrow."}},
        ]:
            self.assertIsNone(signals.extract(post("Codex reset tomorrow", **fields), NOW))

    @patch("reset_signals.HTTPSConnection")
    def test_single_search_handles_long_posts_and_deduplicates_replies(self, connection):
        item = post("Truncated", note_tweet={"text": "Codex reset tomorrow."},
                    referenced_tweets=[{"type": "replied_to"}])
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps({"data": [item, item], "meta": {
            "result_count": 2, "next_token": "cursor"}}).encode()
        result = signals.collect("fake-token", NOW)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["entries"], [signals.extract(item, NOW)])
        self.assertNotIn("fake-token", json.dumps(result))
        connection.assert_called_once_with("api.x.com", timeout=15)
        request = connection.return_value.request
        request.assert_called_once()
        method, path = request.call_args.args
        self.assertEqual((method, urlsplit(path).path), ("GET", "/2/tweets/search/recent"))
        params = parse_qs(urlsplit(path).query)
        self.assertEqual(params["start_time"], ["2026-12-31T00:00:00Z"])
        for _, author in signals.AUTHORS.values():
            self.assertIn("from:" + author, params["query"][0])
        self.assertNotIn("fake-token", path)

    @patch("reset_signals.HTTPSConnection")
    def test_errors_do_not_look_like_successful_empty_searches(self, connection):
        self.assertEqual(signals.collect("", NOW)["status"], "unconfigured")
        connection.assert_not_called()
        response = connection.return_value.getresponse.return_value
        for code, status in [(302, "unavailable"), (401, "unavailable"), (429, "limited"), (402, "limited")]:
            response.status = code
            self.assertEqual(signals.collect("x", NOW), {"checked": NOW, "status": status, "entries": []})
        response.status = 200
        for data in [b"html", b"{}", b'{"errors":[{}], "meta":{"result_count":0}}']:
            response.read.return_value = data
            self.assertEqual(signals.collect("x", NOW)["status"], "unavailable")
        response.read.return_value = b'{"meta":{"result_count":0}}'
        self.assertEqual(signals.collect("x", NOW)["status"], "ok")
        response.read.side_effect = TimeoutError("fake-token")
        self.assertEqual(signals.collect("fake-token", NOW),
                         {"checked": NOW, "status": "unavailable", "entries": []})


if __name__ == "__main__":
    unittest.main()
