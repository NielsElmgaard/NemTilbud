"""Q5 of issue #100: batch size limit and back-to-back load on the app API.

1. Finds the largest number of keys one read request accepts.
2. Sends `rounds` batched `offerProducts` requests back to back, without
   pauses, and reports status codes, latency and any rate-limit headers.

Usage: ETILBUDSAVIS_APP_API_KEY=... python3 probe_rate.py snapshot.json [rounds]
"""

from __future__ import annotations

import json
import statistics
import sys
import time
import urllib.error
from collections import Counter

import tjek_clients as t


def main() -> None:
    snapshot = json.load(open(sys.argv[1], encoding="utf-8"))
    rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    ids = list(snapshot["offers"])

    print("batch size limit:")
    for size in (40, 50, 64, 80, 100, 101, 128):
        try:
            lines = t.app_read([("offerProducts", {"publicId": i}) for i in ids[:size]])
            print(f"  {size:>4} keys -> HTTP 200, {sum(1 for l in lines if l.get('status') == 'success')} success lines")
        except urllib.error.HTTPError as error:
            print(f"  {size:>4} keys -> HTTP {error.code} {error.read()[:200]!r}")

    t.LOG.entries.clear()
    started = time.monotonic()
    for n in range(rounds):
        chunk = [ids[(n * 40 + k) % len(ids)] for k in range(40)]
        t.app_read([("offerProducts", {"publicId": i}) for i in chunk])
    elapsed = time.monotonic() - started
    seconds = [e["seconds"] for e in t.LOG.entries]
    print(
        f"{rounds} back-to-back requests of 40 keys in {elapsed:.1f}s:",
        dict(Counter(e["status"] for e in t.LOG.entries)),
        f"median {statistics.median(seconds):.2f}s max {max(seconds):.2f}s",
        "headers", dict(Counter(json.dumps(e["headers"], sort_keys=True) for e in t.LOG.entries)),
    )


if __name__ == "__main__":
    main()
