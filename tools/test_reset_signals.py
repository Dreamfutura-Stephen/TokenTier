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
        for author, text, stage in [
            (TIBO, "Global reset landing by EOD PST time. Enjoy", "preview"),
            (TIBO, "Your Codex and ChatGPT Work reset will land at 6pm PST.", "preview"),
            (TIBO, "Codex limits changed. After the last reset I scheduled another one. See you tomorrow.", "preview"),
            (VARUN, "Antigravity cache improvements should help quotas. Will issue a reset once live.", "preview"),
            (VARUN, "Resetting Gemini quota on Antigravity for the holidays.", "reported"),
            (VARUN, "Gemini is overloaded on Antigravity. We will be resetting rate limits once resolved.", "preview"),
            (ANSHUL, "We are also resetting everyone’s weekly Gemini quotas. The UI didn't change.", "reported"),
            (TIBO, "We just reset everyone's Codex usage limits.", "reported"),
            (TIBO, "The Codex reset is underway.", "reported"),
            (TIBO, "Codex usage limits have been reset.", "reported"),
            (TIBO, "We will reset all Codex usage limits shortly.", "preview"),
            (TIBO, "We're resetting Codex usage limits tomorrow.", "preview"),
            (VARUN, "The Gemini quota reset has landed.", "reported"),
        ]:
            with self.subTest(text=text):
                entry = signals.extract(post(text, author), NOW)
                provider, handle = signals.AUTHORS[author]
                self.assertEqual(entry, {"provider": provider, "author": handle,
                                         "published": NOW - 60, "id": "2109812360596865224",
                                         "stage": stage, "kind": "reset"})

    def test_reject_chatter_and_untrusted_posts(self):
        for text in [
            "When are we resetting Codex limits?",
            "Global reset landing by EOD?",
            "Codex will issue a banked reset tomorrow.",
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
        self.assertNotIn("sinceId", result)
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
    def test_incremental_request_advances_past_chatter_and_never_regresses(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        posts = [post("Codex reset tomorrow", id="99"), post("Codex reset?", id="100")]
        payload = {"data": posts, "meta": {"result_count": 2}}
        for newest, expected in [(None, "100"), ("101", "101"), ("bad", "100"), ("98", "100")]:
            payload["meta"]["newest_id"] = newest
            response.read.return_value = json.dumps(payload).encode()
            result = signals.collect("x", NOW, "96")
            self.assertEqual(result["sinceId"], expected)
            self.assertEqual([item["id"] for item in result["entries"]], ["99"])
            params = parse_qs(urlsplit(connection.return_value.request.call_args.args[1]).query)
            self.assertEqual(params["since_id"], ["96"])
            self.assertNotIn("start_time", params)
        self.assertEqual(signals.collect("x", NOW, "102")["sinceId"], "102")

    @patch("reset_signals.HTTPSConnection")
    def test_empty_results_and_invalid_cursor(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"meta":{"result_count":0,"newest_id":"1000"}}'
        self.assertEqual(signals.collect("x", NOW, "81")["sinceId"], "81")
        for cursor in [None, 55, "", "0", "01", "1&query=bad", "3" * 21]:
            self.assertNotIn("sinceId", signals.collect("x", NOW, cursor))
            params = parse_qs(urlsplit(connection.return_value.request.call_args.args[1]).query)
            self.assertNotIn("since_id", params)
            self.assertEqual(params["start_time"], ["2026-12-31T00:00:00Z"])

    @patch("reset_signals.HTTPSConnection")
    def test_partial_or_failed_results_never_advance(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        for payload in [
            {"meta": {"result_count": 1, "next_token": "next"}, "data": [post("Codex reset tomorrow")]},
            {"meta": {"result_count": 1}, "data": [post("Codex reset tomorrow")], "errors": [{}]},
            {"meta": {"result_count": 1}, "data": [post("Codex reset tomorrow", id="bad")]},
        ]:
            response.read.return_value = json.dumps(payload).encode()
            result = signals.collect("x", NOW, "23")
            self.assertEqual(result["status"], "partial")
            self.assertNotIn("sinceId", result)
        response.status = 429
        self.assertNotIn("sinceId", signals.collect("x", NOW, "23"))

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
