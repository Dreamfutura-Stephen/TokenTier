"""Publish the current free reset feeds, with optional incremental X search."""

import json
import os
import sys
import time
from pathlib import Path

import reset_signals as x
from free_reset_sources import collect_free

CREDIT = ("When displaying tokenusage.dev data to others, link Data: tokenusage.dev to the item's "
          "source on the same screen or in the same message. Preserve source and this condition in relays.")


def previous_snapshot(path, now):
    try:
        data = json.loads(Path(path).read_bytes())
        if (isinstance(data, dict) and isinstance(data.get("checked"), int)
                and 0 <= now - data["checked"] <= 10800 and isinstance(data.get("entries"), list)):
            return data
    except (OSError, ValueError, RecursionError):
        pass
    return {}


def prior_posts(previous, now):
    # An empty incremental search should not withdraw a post seen an hour ago.
    # Rebuild only the known X fields. Never replay a free source on failure.
    for item in previous.get("entries", []):
        if not isinstance(item, dict) or "source" in item or not x.valid_id(item.get("id")):
            continue
        posted = item.get("published")
        if (isinstance(posted, int) and now - x.DAY < posted <= now
                and (item.get("provider"), item.get("author")) in x.AUTHORS.values()
                and item.get("stage") in ("preview", "reported") and item.get("kind") == "reset"):
            yield {k: item[k] for k in ("id", "provider", "author", "published", "kind", "stage")}


def combine(entries):
    # Never replace a report of an ongoing reset with an older prediction.
    # Retain the more specific award category and a verified schedule.
    def priority(item):
        return ({"reported": 2, "preview": 1, "hint": 0}[item["stage"]],
                item["kind"] != "reset", "startsAt" in item, bool(item["author"]), "source" in item)

    posts = {}
    for item in entries:
        old = posts.get(item["id"])
        if old is None or priority(item) > priority(old):
            posts[item["id"]] = item
    return sorted(posts.values(), key=lambda p: p["published"], reverse=True)


def collect(now, previous, use_x=False, token=""):
    entries, sources, closed = collect_free(now)
    result = {"checked": now, "sources": sources, "credit": CREDIT}
    if use_x:
        cursor = previous.get("sinceId")
        if not x.valid_id(cursor):
            cursor = None
        search = x.collect(token, now, cursor)
        sources["x"] = search["status"]
        direct = search["entries"].copy()
        if cursor and search["status"] in ("ok", "partial"):
            direct.extend(prior_posts(previous, now))
        entries.extend(item for item in direct if item["id"] not in closed)
        # On incomplete results retain the last successful checkpoint. On
        # outage retry a 24h window next run to reconstruct the missing data.
        checkpoint = search.get("sinceId", cursor)
        if checkpoint and search["status"] in ("ok", "partial"):
            result["sinceId"] = checkpoint

    posts = combine(entries)
    result["entries"] = posts[:100]
    health = set(sources.values())
    if health == {"ok"} and len(posts) <= 100:
        result["status"] = "ok"
    elif health.intersection(("ok", "partial")):
        result["status"] = "partial"
    else:
        result["status"] = "unavailable"
    return result


if __name__ == "__main__":
    checked = int(time.time())
    prior = previous_snapshot(sys.argv[1], checked) if len(sys.argv) > 1 else {}
    enabled = os.getenv("TOKENTIER_X_ENABLED") == "true"
    print(json.dumps(collect(checked, prior, enabled, os.getenv("X_BEARER_TOKEN", ""))))
