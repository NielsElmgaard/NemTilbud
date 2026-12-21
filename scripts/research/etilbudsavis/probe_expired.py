"""Q4 of issue #100: does `offerProducts` still answer once an Offer has expired?

Takes up to `per_week` Offer ids per Chain and start date from the local
database (read-only) whose Offer has ended, and asks the app API for
`offerProducts` and `offer` of each.

Usage: ETILBUDSAVIS_APP_API_KEY=... python3 probe_expired.py [db] [per_week]
"""

from __future__ import annotations

import sqlite3
import sys
from collections import Counter
from datetime import datetime, timezone

import tjek_clients as t


def main() -> None:
    db_path = sys.argv[1] if len(sys.argv) > 1 else "../../../data/nemtilbud.db"
    per_week = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    weeks = db.execute(
        "SELECT chain_id, substr(valid_from, 1, 10), max(valid_to), count(*) FROM offers"
        " WHERE source = 'tjek' AND valid_to < ? GROUP BY 1, 2 HAVING count(*) >= 5 ORDER BY 1, 2",
        (now,),
    ).fetchall()
    print(f"probed at {now}Z")
    print("chain | starts | ended by | asked | offerProducts non-empty | offer still served")
    for chain, starts, ended, _ in weeks:
        ids = [row[0] for row in db.execute(
            "SELECT external_id FROM offers WHERE source = 'tjek' AND chain_id = ? AND substr(valid_from, 1, 10) = ? AND valid_to < ? LIMIT ?",
            (chain, starts, now, per_week),
        )]
        products = t.app_read_chunked([("offerProducts", {"publicId": i}) for i in ids])
        offers = t.app_read_chunked([("offer", {"publicId": i}) for i in ids])
        non_empty = sum(1 for line in products if line.get("value"))
        served = Counter(line.get("status") for line in offers)["success"]
        print(f"{chain} | {starts} | {ended[:10]} | {len(ids)} | {non_empty} | {served}")


if __name__ == "__main__":
    main()
