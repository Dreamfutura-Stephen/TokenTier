"""Optional X search. Credentials are supplied only by the shared collector."""

import json
import re
from contextlib import closing
from datetime import datetime, timezone
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode

# A reused handle cannot pass the immutable author ID check.
AUTHORS = {
    "1953337039510003712": ("codex", "thsottiaux"),
    "1086145626633494528": ("gemini", "_mohansolo"),
    "1591292340714369024": ("gemini", "_anshulr"),
}
DAY = 86400
MAX_BYTES = 2_000_000


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{0,19}", value) is not None


def reset_stage(provider, text):
    text = re.sub(r"https?://\S+", "", text.lower().replace("’", "'"))
    text = " ".join(text.split())
    if re.search(r"\b(?:rt|cancel\w*|postpon\w*|delay\w*|rumou?rs?|api|passwords?|sessions?|banked|vouchers?)\b", text):
        return None
    if provider == "codex":
        # Tibo sometimes omits the product name from short global announcements.
        if re.fullmatch(r"(?:global reset landing by eod(?: p[sd]?t)?(?: time)?[.! ]*(?:enjoy)?|tomorrow = reset)[.! ]*", text):
            return "preview"
        if not re.search(r"\bcodex\b", text):
            return None
    elif not re.search(r"\b(?:gemini|antigravity)\b", text):
        return None

    if not re.search(r"\b(?:quotas?|limits?|usage|credits?|global|everyone|all users)\b", text):
        if not re.search(r"\b(?:codex(?: and chatgpt work)?|gemini|antigravity) reset\b", text):
            return None

    # Only an explicit forward-looking statement can trigger a preview.
    # Present and past reports never promise a future reset.
    stage = None
    for sentence in re.split(r"[.!]\s+", text):
        if "?" in sentence or re.search(
            r"\b(?:no|not|never|\w+n't|might|maybe|could|would|if|"
            r"every|each|normally|usually|automatically|daily at|weekly on|yesterday)\b", sentence
        ):
            continue
        if re.search(
            r"\b(?:(?:already|just|now|have|has|been) reset|"
            r"reset (?:is )?(?:underway|completed?|done|live|rolling out|happening now|has landed)|"
            r"resetting .{0,70}\bnow)\b", sentence
        ):
            return "reported"
        if re.search(
            r"\b(?:we(?:'ll| will| are going to|'re going to) (?:also )?(?:be )?reset(?:ting)?|"
            r"(?:will|going to|'ll) (?:issue|grant|do|give) (?:a |another |a global )?reset|"
            r"resets? (?:will (?:land|happen|start)|landing|coming|tomorrow|tonight|incoming|scheduled)|"
            r"reset(?:ting)?\b.{0,70}\b(?:tomorrow|tonight)|"
            r"(?:quotas?|limits?|usage|credits?) will reset|"
            r"reset\b.{0,80}\bscheduled another (?:one|reset))\b", sentence
        ):
            stage = "preview"
        elif re.search(
            r"\b(?:we(?:'re| are)? (?:also )?reset(?:ting)?|"
            r"(?:quotas?|limits?|usage|credits?) (?:are being|were|was) reset|"
            r"resetting (?:rate limits?|quotas?|all|everyone|your|gemini|codex|antigravity)|"
            r"quotas? reset for (?:all|everyone))\b", sentence
        ):
            stage = "reported"
    return stage


def extract(post, now):
    if not isinstance(post, dict) or not isinstance(post.get("author_id"), str):
        return None
    author = AUTHORS.get(post["author_id"])
    post_id = post.get("id")
    if not author or not valid_id(post_id):
        return None
    refs = post.get("referenced_tweets", [])
    if not isinstance(refs, list) or any(not isinstance(r, dict) or r.get("type") == "retweeted" for r in refs):
        return None
    created = post.get("created_at")
    if not isinstance(created, str) or not created.endswith("Z"):
        return None
    try:
        published = int(datetime.fromisoformat(created[:-1] + "+00:00").timestamp())
    except (ValueError, OverflowError, OSError):
        return None
    if not now - DAY < published <= now:
        return None
    note = post.get("note_tweet")
    text = note.get("text") if isinstance(note, dict) else post.get("text")
    provider, handle = author
    stage = reset_stage(provider, text) if isinstance(text, str) else None
    if not stage:
        return None
    return {"provider": provider, "author": handle, "id": post_id, "published": published,
            "kind": "reset", "stage": stage}


def collect(token, now, since_id=None):
    report = {"checked": now, "status": "unconfigured", "entries": []}
    if not isinstance(token, str) or not token.strip():
        return report
    report["status"] = "unavailable"
    accounts = " OR ".join("from:" + name for _, name in AUTHORS.values())
    params = {
        "query": f"({accounts}) (reset OR resets OR resetting) -is:retweet",
        "tweet.fields": "author_id,created_at,note_tweet,referenced_tweets",
        "max_results": 100,
    }
    if valid_id(since_id):
        params["since_id"] = since_id
    else:
        since_id = None
        params["start_time"] = datetime.fromtimestamp(now - DAY, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    query = urlencode(params)
    try:
        # HTTPSConnection never follows a redirect with the authorization header.
        with closing(HTTPSConnection("api.x.com", timeout=15)) as client:
            client.request("GET", "/2/tweets/search/recent?" + query, headers={"Authorization": "Bearer " + token})
            response = client.getresponse()
            if response.status in (402, 429):
                report["status"] = "limited"
            if response.status != 200:
                return report
            data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                return report
            payload = json.loads(data)
    except (HTTPException, OSError, ValueError, RecursionError):
        return report
    if not isinstance(payload, dict) or not isinstance(payload.get("meta"), dict):
        return report
    posts = payload.get("data", [])
    meta = payload["meta"]
    if not isinstance(posts, list) or meta.get("result_count") != len(posts):
        return report
    if not posts and payload.get("errors"):
        return report
    entries = {}
    # Advance past irrelevant posts too. Never skip unread results on errors
    # or pagination, and do not trust an ID from an empty response.
    partial = bool(payload.get("errors") or meta.get("next_token"))
    candidates = [since_id]
    if posts:
        candidates.append(meta.get("newest_id"))
    for post in posts:
        if not isinstance(post, dict) or not valid_id(post.get("id")):
            partial = True
            continue
        candidates.append(post["id"])
        entry = extract(post, now)
        if entry:
            entries[entry["id"]] = entry
    report["entries"] = sorted(entries.values(), key=lambda x: x["published"], reverse=True)
    report["status"] = "partial" if partial else "ok"
    newest = max((value for value in candidates if valid_id(value)), key=int, default=None)
    if newest and not partial:
        report["sinceId"] = newest
    return report
