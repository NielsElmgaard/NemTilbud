"""Issue #143, Lidl: the leaflet API behind lidl.dk's tilbudsavis against Tjek v2.

Reads the flyer slugs from lidl.dk's tilbudsavis page (one request), each
flyer from endpoints.leaflets.schwarz/v4/flyer (one request each), and the
v2 Offers NemTilbud's Tjek adapter reads (from v2_unit_prices.ts). Reports
what a flyer product carries and how many flyer products and v2 Offers match
on price and words.

    npx tsx scripts/research/chains/v2_unit_prices.ts lidl > v2-lidl.json   # from the repo root
    python3 probe_lidl_flyers.py v2-lidl.json lidl-flyers.json
"""

from __future__ import annotations

import collections
import datetime as dt
import json
import re
import sys
import urllib.parse

from matching import local_day, word_score
from polite_http import get, get_json, log_summary

OVERVIEW = "https://www.lidl.dk/c/tilbudsavis/s10013730"
FLYER = "https://endpoints.leaflets.schwarz/v4/flyer?flyer_identifier={slug}&region_id=0&region_code=0"


def flyer_slugs() -> list[str]:
    status, body = get(OVERVIEW, accept="text/html")
    if status != 200:
        raise RuntimeError(f"{OVERVIEW}: HTTP {status}")
    return sorted(set(re.findall(r"tilbudsavis/([a-z0-9-]+)/ar/0", body.decode("utf-8", "replace"))))


def parse_price(value) -> float | None:
    try:
        return float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        return None


def main(v2_path: str, out_path: str) -> None:
    v2 = json.load(open(v2_path, encoding="utf-8"))
    fetched_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    flyers = []
    for slug in flyer_slugs():
        body = get_json(FLYER.format(slug=urllib.parse.quote(slug)))
        flyers.append({**body["flyer"], "slug": slug})

    report: dict = {"fetchedAt": fetched_at, "v2FetchedAt": v2["fetchedAt"], "flyers": []}
    product_fields = collections.Counter()
    for flyer in flyers:
        # A dict keyed by an internal id, or an empty list when the flyer has no products.
        products = list(flyer["products"].values()) if isinstance(flyer["products"], dict) else list(flyer["products"])
        product_fields.update(key for p in products for key in p)
        start, end = dt.date.fromisoformat(flyer["offerStartDate"]), dt.date.fromisoformat(flyer["offerEndDate"])
        # v2 Offers live in the flyer's offer dates.
        v2_live = [o for o in v2["offers"] if local_day(o["validFrom"]) <= end and local_day(o["validTo"]) >= start]
        matched_products, matched_offers = 0, set()
        for p in products:
            price = parse_price(p.get("price"))
            hits = [
                o["id"]
                for o in v2_live
                if price is not None and abs(o["upstreamPrice"] - price) < 0.005 and word_score(p["title"], "", o["title"])
            ]
            matched_products += bool(hits)
            matched_offers.update(hits)
        by_circular = collections.Counter(o["circularLabel"] for o in v2_live if o["id"] in matched_offers)
        report["flyers"].append(
            {
                "slug": flyer["slug"],
                "title": flyer["title"],
                "name": flyer["name"],
                "status": flyer.get("status"),
                "startDate": flyer["startDate"],
                "endDate": flyer["endDate"],
                "offerStartDate": flyer["offerStartDate"],
                "offerEndDate": flyer["offerEndDate"],
                "products": len(products),
                "productsWithPrice": sum(1 for p in products if parse_price(p.get("price")) is not None),
                "productsMatchedToV2": matched_products,
                "v2OffersInDates": len(v2_live),
                "v2OffersMatched": len(matched_offers),
                "v2OffersMatchedByCircular": dict(by_circular),
            }
        )
    report["productFields"] = dict(product_fields)
    report["v2Circulars"] = v2["circulars"]
    report["http"] = log_summary()
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: probe_lidl_flyers.py <v2-lidl.json> <out.json>")
    main(sys.argv[1], sys.argv[2])
