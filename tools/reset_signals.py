"""Poll X once and publish only short-lived reset hints, never post text or credentials."""

import json
import os
import re
import time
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


def announces_reset(provider, text):
    text = re.sub(r"https?://\S+", "", text.lower().replace("’", "'"))
    text = " ".join(text.split())
    if re.search(r"\b(?:rt|cancel\w*|postpon\w*|delay\w*|rumou?rs?|api|passwords?|sessions?)\b", text):
        return False
    if provider == "codex":
        # Tibo sometimes omits the product name from short global announcements.
        if re.fullmatch(r"(?:global reset landing by eod(?: p[sd]?t)?(?: time)?[.! ]*(?:enjoy)?|tomorrow = reset)\W*", text):
            return True
        if not re.search(r"\bcodex\b", text):
            return False
    elif not re.search(r"\b(?:gemini|antigravity)\b", text):
        return False

    if not re.search(r"\b(?:quotas?|limits?|usage|credits?|global|everyone|all users)\b", text):
        if not re.search(r"\b(?:codex(?: and chatgpt work)?|gemini|antigravity) reset\b", text):
            return False

    # Keep questions and routine billing descriptions out of the signal feed.
    # Other sentences in a long post may discuss unrelated changes.
    for sentence in re.split(r"[.!]\s+", text):
        if "?" in sentence or re.search(
            r"\b(?:no|not|never|\w+n't|might|maybe|could|would|if|"
            r"every|each|normally|usually|automatically|daily at|weekly on|yesterday)\b", sentence
        ):
            continue
        if re.search(
            r"\b(?:we(?:'re| are|'ll| will)? (?:just |also |now |going to )?reset(?:ting)?|"
            r"(?:will|going to|'ll) (?:issue|grant|do|give) (?:a |another |a global )?reset|"
            r"resets? (?:will (?:land|happen|start)|landing|coming|tomorrow|tonight|"
            r"happening|underway|incoming|scheduled|rolling out|at \d+)|"
            r"(?:quotas?|limits?|usage|credits?) (?:will reset|are being reset)|"
            r"(?:will be |are )?resetting (?:rate limits?|quotas?|all|everyone|your|gemini|codex|antigravity)|"
            r"quotas? reset for (?:all|everyone)|"
            r"reset\b.{0,80}\bscheduled another (?:one|reset))\b", sentence
        ):
            return True
    return False


def extract(post, now):
    if not isinstance(post, dict) or not isinstance(post.get("author_id"), str):
        return None
    author = AUTHORS.get(post["author_id"])
    post_id = post.get("id")
    if not author or not isinstance(post_id, str) or not re.fullmatch(r"[1-9][0-9]{0,19}", post_id):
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
    if not isinstance(text, str) or not announces_reset(provider, text):
        return None
    return {"provider": provider, "author": handle, "id": post_id, "published": published}


def collect(token, now):
    report = {"checked": now, "status": "unconfigured", "entries": []}
    if not token:
        return report
    report["status"] = "unavailable"
    accounts = " OR ".join("from:" + name for _, name in AUTHORS.values())
    query = urlencode({
        "query": f"({accounts}) (reset OR resets OR resetting) -is:retweet",
        "tweet.fields": "author_id,created_at,note_tweet,referenced_tweets",
        "start_time": datetime.fromtimestamp(now - DAY, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "max_results": 100,
    })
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
    for post in posts:
        entry = extract(post, now)
        if entry:
            entries[entry["id"]] = entry
    report["entries"] = sorted(entries.values(), key=lambda x: x["published"], reverse=True)
    report["status"] = "partial" if payload.get("errors") or meta.get("next_token") else "ok"
    return report


if __name__ == "__main__":
    print(json.dumps(collect(os.environ.get("X_BEARER_TOKEN", "").strip(), int(time.time()))))
