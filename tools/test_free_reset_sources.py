import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import free_reset_sources as free


NOW = 1798761600  # 2027-01-01 00:00 UTC
CHECKED = "2027-01-01T00:00:00.000Z"
POSTED = "2026-12-31T23:50:00Z"
LATER = "2027-01-01T01:00:00Z"


def item(post_id, kind="automatic"):
    return {"postId": post_id, "postedAt": POSTED, "resetType": kind, "url": "https://x.com/i/status/" + post_id}


def scheduled(**updates):
    return {"announced_at": POSTED, "url": "https://x.com/thsottiaux/status/123", "certainty": "announced",
            "source": "thsottiaux", "scheduled_for": LATER, **updates}


def embed(author="thsottiaux", message="Global reset landing by EOD PST time. Enjoy"):
    return {"author_url": "https://x.com/" + author, "html": '<blockquote><p lang="en">' + message + '</p></blockquote>'}


class FreeSourcesTest(unittest.TestCase):
    def setUp(self):
        self.feeds = {key: {"source": source, "lastPolledAt": CHECKED, "resets": []}
                      for key, (_, _, source) in free.FEEDS.items()}
        self.feeds["codexReset"] = {"source": "https://codexreset.ai", "generated_at": CHECKED, "scheduled": None}
        self.embeds = {}
        self.queries = []

    def get(self, host, path, *args):
        if host == "publish.x.com":
            post = parse_qs(urlsplit(path).query)["url"][0]
            self.queries.append(post)
            return self.embeds.get(post.split("/")[-1])
        key = next(k for k, spec in free.FEEDS.items() if spec[:2] == (host, path))
        return self.feeds[key]

    def collect(self):
        with patch("free_reset_sources._get", side_effect=self.get):
            posts, health, self.closed = free.collect_free(NOW)
            return posts, health

    def test_future_progressive_and_past_reference(self):
        self.feeds["gemini"]["resets"] = [item("789")]
        for text, expected in [("We're resetting Gemini quotas tomorrow.", "preview"),
                               ("Yesterday we said we will reset Gemini quotas.", "hint")]:
            self.embeds["789"] = embed("_mohansolo", text)
            self.assertEqual(self.collect()[0][0]["stage"], expected)

    def test_active_holiday_reset_is_not_a_future_announcement(self):
        self.feeds["gemini"]["resets"] = [item("789")]
        self.embeds["789"] = embed("_mohansolo", "Starting the year with a reset for all Gemini quota.")
        entries, _ = self.collect()
        self.assertEqual(entries[0]["stage"], "reported")

    def test_verified_staff_and_grant_types(self):
        self.feeds["codex"]["resets"] = [item("123", "banked"), item("456", "both")]
        self.feeds["gemini"]["resets"] = [item("789"), item("321")]
        self.embeds = {"123": embed(), "456": embed(message="We have reset Codex quotas."),
                       "789": embed("_mohansolo", "We will be resetting Gemini rate limits."),
                       "321": embed("_anshulr", "We're resetting everyone's weekly Gemini quotas.")}
        entries, statuses = self.collect()
        self.assertEqual(set(statuses.values()), {"ok"})
        self.assertEqual([(e["author"], e["kind"], e["stage"]) for e in entries], [
            ("thsottiaux", "voucher", "preview"), ("thsottiaux", "both", "reported"),
            ("_mohansolo", "reset", "preview"), ("_anshulr", "reset", "reported")])
        self.assertEqual(entries[-1]["source"], "https://tokenusage.dev/antigravity-reset")
        self.assertNotIn("EOD", json.dumps(entries))

    def test_scheduled_time_only_for_verified_announced_previews(self):
        self.feeds["codex"]["resets"] = [item("123")]
        self.feeds["codexReset"]["scheduled"] = scheduled()
        self.embeds["123"] = embed(message="Your Codex reset will land at 5pm PST.")
        entries, _ = self.collect()
        self.assertEqual(self.queries, ["https://x.com/i/status/123"])
        self.assertNotIn("startsAt", entries[0])
        self.assertEqual(entries[1], {"provider": "codex", "id": "123", "author": "thsottiaux",
                                     "kind": "reset", "published": NOW - 600, "stage": "preview",
                                     "source": "https://codexreset.ai/", "startsAt": NOW + 3600})
        self.feeds["codex"]["resets"] = []
        for schedule, stage in [(scheduled(certainty="hinted"), "hint"), (scheduled(scheduled_for=None), "preview")]:
            self.feeds["codexReset"]["scheduled"] = schedule
            entries, _ = self.collect()
            self.assertEqual(entries[0]["stage"], stage)
            self.assertNotIn("startsAt", entries[0])
        for schedule in [None, scheduled(scheduled_for=CHECKED), scheduled(scheduled_for="2027-01-02"),
                         scheduled(url="https://x.com/_anshulr/status/123"), scheduled(certainty="cancelled")]:
            self.feeds["codexReset"]["scheduled"] = schedule
            self.assertEqual(self.collect()[0], [])

    def test_only_matching_explicit_delivery_supersedes_an_earlier_preview(self):
        self.embeds["123"] = embed()
        self.feeds["codex"]["resets"] = [item("123")]
        schedule = self.feeds["codexReset"]
        delivered = {"id": "123", "url": "https://x.com/thsottiaux/status/123", "delivered_at": CHECKED}
        schedule["events"] = [delivered]
        self.assertEqual(self.collect()[0][0]["stage"], "reported")
        for patch_fields in [{"id": "456"}, {"delivered_at": None}, {"delivered_at": LATER},
                             {"url": "https://x.com/other/status/123"}, {"seeded": True}]:
            schedule["events"] = [{**delivered, **patch_fields}]
            self.assertEqual(self.collect()[0][0]["stage"], "preview")
        schedule["scheduled"] = scheduled(scheduled_for=CHECKED)
        self.assertEqual(self.collect()[0][0]["stage"], "hint")
        self.assertIn("123", self.closed)
        self.embeds["123"] = embed(message="The Codex reset is complete.")
        self.assertEqual(self.collect()[0][0]["stage"], "reported")

    def test_unverified_or_ambiguous_posts_are_hints_only(self):
        self.feeds["codexReset"]["scheduled"] = scheduled()
        for response in [None, {}, embed(message="Reset tomorrow?"), embed(message="Codex reset tomorrow…"),
                         embed(message="Codex quota will not reset"), embed(message="A reset might be coming")]:
            self.embeds["123"] = response
            entries, _ = self.collect()
            self.assertEqual(entries[0]["stage"], "hint")
            self.assertNotIn("startsAt", entries[0])
        self.embeds["123"] = embed(message="We just reset Codex limits.")
        self.assertEqual(self.collect()[0], [])

    def test_malformed_stale_and_cross_product_posts_are_skipped(self):
        self.feeds["gemini"]["resets"] = [None, item("abc"), item("1"), item("2"), item("3"),
                                          dict(item("4"), postedAt="2026-12-31T00:00:00Z"),
                                          dict(item("5"), url="https://x.com/i/status/7"), item("6")]
        self.embeds = {"1": embed(), "2": dict(embed("_anshulr"), url="https://x.com/_anshulr/status/8"),
                       "3": {"deleted": True}, "6": embed("_mohansolo", "We will reset Gemini quotas.")}
        entries, statuses = self.collect()
        self.assertEqual([e["id"] for e in entries], ["6"])
        self.assertEqual(statuses["gemini"], "partial")
        self.assertEqual(len(self.queries), 4)
        self.assertIn("3", self.closed)

    def test_stale_checks_are_not_reported_as_successful_empty_feeds(self):
        self.feeds["codex"]["lastPolledAt"] = "2026-12-31T20:59:59Z"
        self.feeds["codexReset"]["generated_at"] = None
        self.assertEqual(self.collect(), ([], {"codex": "unavailable", "gemini": "ok", "codexReset": "unavailable"}))
        self.feeds["gemini"]["source"] = "https://tokenusage.dev/resets"
        self.assertEqual(set(self.collect()[1].values()), {"unavailable"})

    def test_oembed_is_bounded_even_when_the_response_is_malformed(self):
        self.feeds["codex"]["resets"] = [item(str(i)) for i in range(1, 25)]
        self.embeds = {str(i): {"deleted": True} for i in range(1, 25)}
        entries, statuses = self.collect()
        self.assertEqual(len(self.queries), free.MAX_CHECKS)
        self.assertTrue(all(e["stage"] == "hint" and not e["author"] for e in entries))
        self.assertEqual(statuses["codex"], "partial")

    @patch("free_reset_sources.HTTPSConnection")
    def test_network_errors_and_redirects_do_not_leak_credentials(self, connection):
        client = connection.return_value
        response = client.getresponse.return_value
        for code, data in [(302, b"{}"), (200, b"html"), (200, b"[]" + b" " * 1000000)]:
            response.status, response.read.return_value = code, data
            self.assertEqual(set(free.collect_free(NOW)[1].values()), {"unavailable"})
        client.getresponse.side_effect = TimeoutError()
        self.assertEqual(set(free.collect_free(NOW)[1].values()), {"unavailable"})
        self.assertEqual(client.request.call_count, 12)
        self.assertEqual(client.request.call_args.kwargs["headers"], {"Accept": "application/json"})
