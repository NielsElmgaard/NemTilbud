"""Issue #143, Lidl: the leaflet API behind lidl.dk's tilbudsavis against Tjek v2.

Reads the flyer slugs from lidl.dk's tilbudsavis page (one request), each
flyer from endpoints.leaflets.schwarz/v4/flyer (one request each), and the
v2 Offers NemTilbud's Tjek adapter reads (from v2_unit_prices.ts). Reports
what a flyer product carries and how many flyer products and v2 Offers match
on price and words.

    python3 probe_lidl_flyers.py /tmp/v2-lidl.json lidl-flyers.json

"Flyer" is the API's word; in NemTilbud's terms a flyer is a Circular, and a
flyer product is a row of the source, not a NemTilbud Product.
"""

from __future__ import annotations

import collections
import datetime as dt
import json
import re
import sys
import urllib.parse

from matching import local_day, same_price, word_score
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
    all_matched: set[str] = set()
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
            scored = [(word_score(p["title"], "", o["title"]), o["id"]) for o in v2_live if same_price(price, o)]
            best = max((score for score, _ in scored), default=0)
            # Keep the Offers sharing the most words; ties stay (the Weekendavis repeats Lidl avis Offers).
            hits = [offer_id for score, offer_id in scored if best and score == best]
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
        all_matched.update(matched_offers)
    report["productFields"] = dict(product_fields)
    # Per v2 Circular: Offers, how many start after the Circular's first day, how many any leaflet product
    # matched, and the titles of those none matched.
    report["v2ByCircular"] = {
        c["label"]: {
            "offers": sum(1 for o in v2["offers"] if o["circularId"] == c["id"]),
            "startingAfterTheCircularsFirstDay": sum(
                1 for o in v2["offers"] if o["circularId"] == c["id"] and local_day(o["validFrom"]) > local_day(c["validFrom"])
            ),
            "matchedByALeafletProduct": sum(1 for o in v2["offers"] if o["circularId"] == c["id"] and o["id"] in all_matched),
            "notMatched": [f'{o["title"]} ({o["upstreamPrice"]})' for o in v2["offers"] if o["circularId"] == c["id"] and o["id"] not in all_matched],
        }
        for c in v2["circulars"]
    }
    report["v2Circulars"] = v2["circulars"]
    report["http"] = log_summary()
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: probe_lidl_flyers.py <v2-lidl.json> <out.json>")
    main(sys.argv[1], sys.argv[2])
