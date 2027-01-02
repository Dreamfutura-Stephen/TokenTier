"""Read public reset metadata and verify staff posts without sending credentials."""

import json
import re
from contextlib import closing
from datetime import datetime
from html import unescape
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode

# Keep the source links required by https://tokenusage.dev/developers.
FEEDS = {
    "codex": ("tokenusage.dev", "/api/resets", "https://tokenusage.dev/resets"),
    "gemini": ("tokenusage.dev", "/api/antigravity-resets", "https://tokenusage.dev/antigravity-reset"),
    "codexReset": ("codexreset.ai", "/api/v1/resets.json", "https://codexreset.ai/"),
}
AUTHORS = {"codex": ("thsottiaux",), "gemini": ("_mohansolo", "_anshulr")}
KINDS = {"automatic": "reset", "banked": "voucher", "both": "both"}
POST = re.compile(r"https://(?:x|twitter)\.com/(\w+)/status/([1-9][0-9]{0,19})", re.ASCII)
MAX_CHECKS = 8


def _get(host, path, limit=1_000_000):
    # Fixed hosts only. Never follow redirects or request a URL from the feed.
    try:
        with closing(HTTPSConnection(host, timeout=8)) as client:
            client.request("GET", path, headers={"Accept": "application/json"})
            response = client.getresponse()
            if host == "publish.x.com" and response.status in (404, 410):
                return {"deleted": True}
            if response.status != 200:
                return None
            body = response.read(limit + 1)
            if len(body) <= limit:
                data = json.loads(body)
                if isinstance(data, dict):
                    return data
    except (HTTPException, OSError, ValueError, RecursionError):
        pass
    return None


def _time(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00)", value):
        raise ValueError("expected UTC")
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def _stage(markup):
    # The first paragraph excludes the author's signature and the embedded date.
    body = re.search(r"<p(?:\s[^>]*)?>(.*?)</p>", markup, re.I | re.S) if isinstance(markup, str) else None
    if not body:
        return "hint"
    text = unescape(re.sub(r"<[^>]*>", " ", body[1])).lower().replace("’", "'")
    text = " ".join(re.sub(r"https?://\S+", "", text).split())
    if (re.search(r"\?|\.\.\.|…|\b(?:no|not|never|might|maybe|could|if|every|each|yesterday|api|password|"
                  r"delay\w*|cancel\w*|postpon\w*|\w+n't)\b", text)
            or not re.search(r"\breset(?:s|ting)?\b", text)):
        return "hint"
    if re.search(r"\b(?:we're|we are) resetting\b.{0,70}\b(?:tomorrow|tonight)\b", text):
        return "preview"
    if re.search(r"\b(?:just reset|have reset|already reset|we've reset|are resetting|we're resetting|"
                 r"starting the (?:year|week|month) with a reset for (?:all|everyone)|"
                 r"(?:has|have) been reset|reset (?:now|completed?|is (?:complete|live|done|rolling out)|"
                 r"landed|has (?:landed|completed)|went live)|enjoy a (?:full )?(?:usage )?reset)\b", text):
        return "reported"
    if re.search(r"\b(?:(?:will|going to|we'll) (?:be |issue a |grant a |do a )?reset(?:ting)?|"
                 r"reset (?:will (?:land|happen|start)|coming|landing|tomorrow|tonight|incoming|scheduled)|"
                 r"tomorrow = reset)\b", text):
        return "preview"
    return "hint"


def _verify(post_id):
    query = urlencode({"url": "https://x.com/i/status/" + post_id, "omit_script": "true"})
    data = _get("publish.x.com", "/oembed?" + query, 65536)
    if not data:
        return "", "hint"
    if data.get("deleted") is True:
        raise ValueError("withdrawn post")
    author = re.fullmatch(r"https://(?:x|twitter)\.com/([a-zA-Z0-9_]+)/?", str(data.get("author_url", "")))
    if not author:
        return "", "hint"
    if data.get("url"):
        post = POST.fullmatch(str(data["url"]))
        if not post or post[2] != post_id or post[1].lower() not in ("i", author[1].lower()):
            raise ValueError("unexpected embedded post")
    return author[1].lower(), _stage(data.get("html"))


def _entry(key, item, now, verified, expired):
    scheduled = key == "codexReset"
    provider = "codex" if scheduled else key
    published = _time(item["announced_at" if scheduled else "postedAt"])
    if published <= now - 86400:
        return None
    post = POST.fullmatch(item["url"])
    if published > now or not post or post[1] not in AUTHORS[provider] + ("i",):
        raise ValueError("unexpected post")
    handle, post_id = post.groups()
    starts = None
    if scheduled:
        if handle != "thsottiaux" or item["certainty"] not in ("announced", "hinted"):
            raise ValueError("unexpected Codex schedule")
        if item.get("scheduled_for") is not None:
            starts = _time(item["scheduled_for"])
            if starts <= now:
                expired.add(post_id)
                return None
        kind = "reset"
    else:
        if item["postId"] != post_id:
            raise ValueError("post id mismatch")
        kind = KINDS[item["resetType"]] if item["resetType"] is not None else "reset"

    if post_id not in verified and len(verified) < MAX_CHECKS:
        verified[post_id] = None
        verified[post_id] = _verify(post_id)
    if post_id in verified and verified[post_id] is None:
        raise ValueError("unusable post")
    author, stage = verified.get(post_id, ("", "hint"))
    if author and (author not in AUTHORS[provider] or handle not in ("i", author)):
        raise ValueError("wrong author")
    if scheduled:
        if stage == "reported":
            return None
        if item["certainty"] == "hinted":
            stage = "hint"
    elif item["resetType"] is None:
        stage = "hint"
    result = {"provider": provider, "author": author, "id": post_id, "published": published,
              "kind": kind, "stage": stage, "source": FEEDS[key][2]}
    if starts and stage == "preview":
        result["startsAt"] = starts
    return result


def _delivered(data, now):
    # An archived event or a matching day alone does not prove a reset.
    rows = data.get("events")
    if not isinstance(rows, list):
        return set()
    delivered = set()
    for event in rows:
        if not isinstance(event, dict) or event.get("seeded") or not event.get("delivered_at"):
            continue
        post = POST.fullmatch(str(event.get("url", "")))
        if not post or post[1] != "thsottiaux" or post[2] != event.get("id"):
            continue
        try:
            if now - 86400 < _time(event["delivered_at"]) <= now:
                delivered.add(post[2])
        except (ValueError, OverflowError, OSError):
            continue
    return delivered


def collect_free(now):
    entries, statuses, verified = [], {}, {}
    delivered, expired = set(), set()
    for key, (host, path, source) in FEEDS.items():
        statuses[key] = "unavailable"
        data = _get(host, path)
        if not data or data.get("source") not in (source, source.rstrip("/")):
            continue
        scheduled = key == "codexReset"
        try:
            checked = _time(data.get("generated_at" if scheduled else "lastPolledAt"))
        except (ValueError, OverflowError, OSError):
            continue
        if not now - 10800 <= checked <= now + 300:
            continue
        if scheduled:
            # Never infer an upcoming event from history, forecasts or an old snapshot.
            if "scheduled" not in data:
                continue
            delivered = _delivered(data, now)
            rows = [] if data["scheduled"] is None else [data["scheduled"]]
        else:
            rows = data.get("resets")
        if not isinstance(rows, list) or len(rows) > 50:
            continue
        statuses[key] = "ok"
        for item in rows:
            try:
                entry = _entry(key, item, now, verified, expired)
            except (KeyError, TypeError, ValueError, OverflowError, OSError):
                statuses[key] = "partial"
                continue
            if entry:
                if not entry["author"]:
                    statuses[key] = "partial"
                entries.append(entry)
    for entry in entries:
        if entry["provider"] == "codex" and entry["stage"] == "preview":
            if entry["id"] in delivered:
                entry["stage"] = "reported"
                entry.pop("startsAt", None)
            elif entry["id"] in expired:
                entry["stage"] = "hint"
    # A paid incremental page can still have a cached preview for a post
    # that is now withdrawn, expired, or known to have already landed.
    closed = expired | delivered | {key for key, pair in verified.items() if not pair or pair[1] == "reported"}
    return entries, statuses, closed
