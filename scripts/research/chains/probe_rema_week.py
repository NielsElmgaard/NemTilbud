"""Issue #143, REMA 1000: one live week of the REMA API against Tjek v2.

Reads the whole assortment from api.digital.rema1000.dk/api/v3/products (4
requests of 1,000) and the v2 Offers that NemTilbud's Tjek adapter reads,
with the Unit Price the sync computes (from v2_unit_prices.ts). Matches every
v2 Offer to the REMA price rows on promotion at the same price in the same
dates, and reports the overlap, the meaning of is_advertised / is_campaign,
and whether REMA's compare_unit_price agrees with NemTilbud's Unit Price.

    python3 probe_rema_week.py /tmp/v2-rema-1000.json rema-week.json

Writes the REMA products (raw) to <out>.products.json, so the analysis can be
re-run offline with --offline. Counts of "rows" are distinct REMA price rows;
one row can match Offers in two overlapping Circulars.
"""

from __future__ import annotations

import collections
import datetime as dt
import json
import re
import sys
from dataclasses import dataclass

from matching import COPENHAGEN, in_unit_price_range, is_alternative_offer, local_day, same_price, word_score
from polite_http import get_json, log_summary

REMA_PRODUCTS = "https://api.digital.rema1000.dk/api/v3/products?per_page=1000&page={page}"
REMA_UNIT = {"kg": "kg", "ltr": "l", "stk": "stk"}
AVISVARE_LABEL = 9001
SIZE_AT_START = re.compile(r"^\s*\d+(?:[.,]\d+)?\s*(GR|KG|ML|CL|LTR|STK|PK)\.?", re.IGNORECASE)
INSIDE = "inside NemTilbud's range (±1 %)"


@dataclass(frozen=True)
class Row:
    """One price row of one REMA product."""

    product: dict
    price: dict

    @property
    def key(self) -> tuple[int, str]:
        return (self.product["id"], self.price["starting_at"])

    @property
    def first_day(self) -> dt.date:
        # REMA writes a Danish calendar day as midnight UTC: "2026-12-13T00:00:00+00:00".
        return dt.date.fromisoformat(self.price["starting_at"][:10])

    @property
    def last_day(self) -> dt.date:
        return dt.date.fromisoformat(self.price["ending_at"][:10])

    @property
    def flags(self) -> str:
        return f"advertised={self.price['is_advertised']}, campaign={self.price['is_campaign']}"

    @property
    def promotional(self) -> bool:
        return self.price["is_advertised"] or self.price["is_campaign"]

    def overlaps(self, offer: dict) -> bool:
        return self.first_day <= local_day(offer["validTo"]) and self.last_day >= local_day(offer["validFrom"])

    def name_score(self, title: str) -> int:
        """See matching.word_score. The text after '/' in underline ("285 GR. / EASIS") is the brand or variety."""
        underline = self.product.get("underline") or ""
        brand = underline.split("/", 1)[1] if "/" in underline else ""
        return word_score(self.product["name"], brand, title)

    def unit_price_check(self, offer: dict) -> str:
        unit = REMA_UNIT.get(self.price.get("compare_unit") or "")
        value = self.price.get("compare_unit_price")
        if unit is None or value is None:
            return "REMA has no compare price"
        if offer["unitPriceMax"] is None:
            return "NemTilbud has no Unit Price"
        if unit != offer["standardUnit"]:
            return "different unit"
        return INSIDE if in_unit_price_range(value, offer) else "outside NemTilbud's range"

    def describe(self) -> dict:
        return {
            "id": self.product["id"],
            "name": self.product["name"],
            "underline": self.product["underline"],
            "price": self.price["price"],
            "flags": self.flags,
            "from": self.price["starting_at"][:10],
            "to": self.price["ending_at"][:10],
            "maxQuantity": self.price["max_quantity"],
            "compareUnitPrice": [self.price["compare_unit_price"], self.price["compare_unit"]],
            "isWeightItem": self.product["is_weight_item"],
        }


def fetch_products() -> list[dict]:
    products: list[dict] = []
    page = 1
    while True:
        body = get_json(REMA_PRODUCTS.format(page=page))
        products.extend(body["data"])
        if page >= body["meta"]["pagination"]["last_page"]:
            return products
        page += 1


def load_products(out_path: str, offline: bool) -> tuple[str, list[dict]]:
    snapshot_path = out_path + ".products.json"
    if offline:
        snapshot = json.load(open(snapshot_path, encoding="utf-8"))
        return snapshot["fetchedAt"], snapshot["products"]
    fetched_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    products = fetch_products()
    json.dump({"fetchedAt": fetched_at, "products": products}, open(snapshot_path, "w", encoding="utf-8"), ensure_ascii=False)
    return fetched_at, products


def match_offers(offers: list[dict], rows: list[Row]) -> dict[str, tuple[str | None, list[Row]]]:
    """Each v2 Offer's REMA rows: promotional, overlapping its dates, sharing a word, at its price; failing
    that, at its Unit Price. Weighed goods (REMA: price of a nominal weight; v2: price per ½ kg) and multi-buys
    ("3 for 35" is 11.67 a piece at REMA) differ in price but agree on Unit Price. A row claimed by several
    Offers stays with the one(s) sharing the most words with it."""

    def candidates(offer: dict, by_unit_price: bool) -> list[tuple[int, Row]]:
        out = []
        for row in rows:
            if not (row.promotional and row.overlaps(offer)):
                continue
            ok = row.unit_price_check(offer) == INSIDE if by_unit_price else same_price(row.price["price"], offer)
            score = row.name_score(offer["title"]) if ok else 0
            if score:
                out.append((score, row))
        return out

    found: dict[str, tuple[str | None, list[tuple[int, Row]]]] = {}
    for offer in offers:
        scored = candidates(offer, by_unit_price=False)
        matched_on = "price"
        if not scored:
            scored = candidates(offer, by_unit_price=True)
            matched_on = "unit price"
        found[offer["id"]] = (matched_on, scored)

    best: dict[tuple[int, str], int] = {}
    for _, scored in found.values():
        for score, row in scored:
            best[row.key] = max(best.get(row.key, 0), score)

    out: dict[str, tuple[str | None, list[Row]]] = {}
    for offer_id, (matched_on, scored) in found.items():
        kept = [row for score, row in scored if score == best[row.key]]
        out[offer_id] = (matched_on if kept else None, kept)
    return out


def main(v2_path: str, out_path: str, offline: bool) -> None:
    v2 = json.load(open(v2_path, encoding="utf-8"))
    offers_by_id = {o["id"]: o for o in v2["offers"]}
    fetched_at, products = load_products(out_path, offline)
    today = dt.datetime.fromisoformat(fetched_at).astimezone(COPENHAGEN).date()
    rows = [Row(p, price) for p in products for price in p["prices"]]

    report: dict = {"remaFetchedAt": fetched_at, "v2FetchedAt": v2["fetchedAt"], "products": len(products)}

    # The REMA side: price rows and what the flags look like.
    advertised_products = {row.product["id"] for row in rows if row.price["is_advertised"]}
    report["pricesPerProduct"] = dict(collections.Counter(len(p["prices"]) for p in products))
    report["flagCombinations"] = dict(collections.Counter(row.flags for row in rows))
    report["avisvareLabel"] = {
        "productsWithLabel": sum(1 for p in products if any(label["id"] == AVISVARE_LABEL for label in p["labels"])),
        "productsWithAnAdvertisedRow": len(advertised_products),
        "productsWithAnAdvertisedRowAndLabel": sum(
            1 for p in products if p["id"] in advertised_products and any(label["id"] == AVISVARE_LABEL for label in p["labels"])
        ),
    }
    future = [row for row in rows if row.first_day > today]
    report["futurePrices"] = {
        "rows": len(future),
        "byFlags": dict(collections.Counter(row.flags for row in future)),
        "firstDays": dict(collections.Counter(row.price["starting_at"][:10] for row in future)),
    }

    links = match_offers(v2["offers"], rows)

    # Per v2 Circular: Offers matched, and the distinct REMA rows they matched.
    by_circular: dict[str, dict] = {}
    rows_by_circular: dict[str, set] = collections.defaultdict(set)
    for offer in v2["offers"]:
        matched_on, matched = links[offer["id"]]
        c = by_circular.setdefault(
            offer["circularLabel"],
            {"v2Offers": 0, "matched": 0, "matchedOnUnitPrice": 0, "matchedOnlyToRowsStartedBeforeTheOffer": 0, "v2Only": 0},
        )
        c["v2Offers"] += 1
        if matched:
            c["matched"] += 1
            c["matchedOnUnitPrice"] += matched_on == "unit price"
            c["matchedOnlyToRowsStartedBeforeTheOffer"] += all(row.first_day < local_day(offer["validFrom"]) for row in matched)
            rows_by_circular[offer["circularLabel"]].update(row.key for row in matched)
        else:
            c["v2Only"] += 1
    for label, c in by_circular.items():
        c["remaRowsMatched"] = len(rows_by_circular[label])
    report["byCircular"] = by_circular

    # The v2 Offers with no match, with the REMA rows that share the most words with each, to see why.
    report["v2Only"] = [
        {
            "circular": offer["circularLabel"],
            "title": offer["title"],
            "price": offer["primaryPrice"],
            "from": local_day(offer["validFrom"]).isoformat(),
            "remaRowsSharingMostWords": [
                row.describe()
                for row in sorted(rows, key=lambda row: -row.name_score(offer["title"]))[:6]
                if row.name_score(offer["title"]) >= 2
            ],
        }
        for offer in v2["offers"]
        if not links[offer["id"]][1]
    ]

    # REMA-only: promotional rows live in the v2 Circulars' dates that no v2 Offer took.
    offers_of_row: dict[tuple[int, str], list[dict]] = collections.defaultdict(list)
    matched_on_of: dict[str, str | None] = {}
    for offer_id, (matched_on, matched) in links.items():
        matched_on_of[offer_id] = matched_on
        for row in matched:
            offers_of_row[row.key].append(offers_by_id[offer_id])
    week_from = min(local_day(o["validFrom"]) for o in v2["offers"])
    week_to = max(local_day(o["validTo"]) for o in v2["offers"])
    live = [row for row in rows if row.promotional and row.first_day <= week_to and row.last_day >= week_from]
    rema_only = [row for row in live if row.key not in offers_of_row]
    all_flags = sorted({row.flags for row in live})
    report["remaPromotional"] = {
        "window": [week_from.isoformat(), week_to.isoformat()],
        "rows": len(live),
        "matchedToV2": len(live) - len(rema_only),
        "remaOnly": len(rema_only),
    }

    # What the flags mean: batch items ("Partivare", sold while stocks last) and how long the price runs.
    def says_partivare(row: Row) -> bool:
        return any("partivare" in (o["description"] or "").lower() for o in offers_of_row.get(row.key, []))

    report["flagMeaning"] = {
        f: {
            "rows": sum(1 for row in live if row.flags == f),
            "isBatchItem": sum(1 for row in live if row.flags == f and row.product["is_batch_item"]),
            "runsLongerThan60Days": sum(1 for row in live if row.flags == f and (row.last_day - row.first_day).days > 60),
            "remaOnly": sum(1 for row in rema_only if row.flags == f),
            "matchedAndV2TextSaysPartivare": sum(1 for row in live if row.flags == f and says_partivare(row)),
            "matched": sum(1 for row in live if row.flags == f and row.key in offers_of_row),
        }
        for f in all_flags
    }
    report["remaOnlyRows"] = [row.describe() for row in rema_only]

    # Q3: per-product pack size and Unit Price on the promotional rows.
    report["sizeFields"] = {
        "promotionalRows": len(live),
        "withCompareUnitPrice": sum(1 for row in live if row.price["compare_unit_price"] is not None),
        "compareUnits": dict(collections.Counter(row.price["compare_unit"] for row in live)),
        "underlineStartsWithSize": sum(1 for row in live if SIZE_AT_START.match(row.product["underline"] or "")),
        "isWeightItem": sum(1 for row in live if row.product["is_weight_item"]),
        "withMaxQuantity": sum(1 for row in live if row.price["max_quantity"]),
    }

    # compare_unit_price against NemTilbud, per distinct row matched on price (rows matched on Unit Price
    # agree by construction). A row is inside when it is inside the range of every Offer it matched.
    price_rows = {key: [o for o in offers if matched_on_of[o["id"]] == "price"] for key, offers in offers_of_row.items()}
    row_by_key = {row.key: row for row in rows}
    checks = collections.Counter()
    outside = []
    for key, offers in price_rows.items():
        if not offers:
            continue
        results = {row_by_key[key].unit_price_check(o) for o in offers}
        result = INSIDE if results == {INSIDE} else sorted(results - {INSIDE})[0]
        checks[result] += 1
        if result == "outside NemTilbud's range":
            outside.append(
                {"rema": row_by_key[key].describe(), "offers": [(o["title"], o["unitPriceMin"], o["unitPriceMax"], o["standardUnit"]) for o in offers]}
            )
    report["unitPriceChecksPerRow"] = dict(checks)
    report["unitPriceOutside"] = outside
    offer_checks = collections.Counter()
    for offer in v2["offers"]:
        matched_on, matched = links[offer["id"]]
        if matched_on == "price":
            offer_checks["all rows inside" if all(row.unit_price_check(offer) == INSIDE for row in matched) else "some row not inside"] += 1
    report["unitPriceChecksPerOffer"] = dict(offer_checks)

    # Purchase limits: does the v2 text of a matched Offer state REMA's max_quantity?
    limit_checks = collections.Counter()
    for key, offers in offers_of_row.items():
        limit = row_by_key[key].price["max_quantity"]
        if not limit:
            limit_checks["no max_quantity"] += 1
        elif any(re.search(rf"flere end {limit} stk", o["description"] or "") for o in offers):
            limit_checks["stated in v2 text"] += 1
        else:
            limit_checks["not in v2 text"] += 1
    report["maxQuantityPerMatchedRow"] = dict(limit_checks)

    # The #100 variant question at the source: Alternative Offers with several REMA products, and how many of
    # those differ in Unit Price. This does not show that every alternative is covered.
    alternatives = [o for o in v2["offers"] if is_alternative_offer(o["title"])]
    report["alternativeOffers"] = {
        "v2": len(alternatives),
        "matched": sum(1 for o in alternatives if links[o["id"]][1]),
        "with2OrMoreRemaProducts": sum(1 for o in alternatives if len({row.product["id"] for row in links[o["id"]][1]}) >= 2),
        "with2OrMoreDistinctCompareUnitPrices": sum(
            1 for o in alternatives if len({row.price["compare_unit_price"] for row in links[o["id"]][1]}) >= 2
        ),
    }

    report["offers"] = [
        {
            "id": o["id"],
            "circular": o["circularLabel"],
            "title": o["title"],
            "price": o["primaryPrice"],
            "nemtilbudUnitPrice": [o["unitPriceMin"], o["unitPriceMax"], o["standardUnit"]],
            "matchedOn": links[o["id"]][0],
            "remaRows": [dict(row.describe(), unitPriceCheck=row.unit_price_check(o)) for row in links[o["id"]][1]],
        }
        for o in v2["offers"]
    ]
    report["http"] = log_summary()

    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    summary_keys = (
        "remaFetchedAt", "v2FetchedAt", "products", "pricesPerProduct", "flagCombinations", "avisvareLabel", "futurePrices",
        "byCircular", "remaPromotional", "flagMeaning", "sizeFields", "alternativeOffers", "unitPriceChecksPerRow",
        "unitPriceChecksPerOffer", "maxQuantityPerMatchedRow", "http",
    )
    print(json.dumps({k: report[k] for k in summary_keys}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--offline"]
    if len(args) != 2:
        sys.exit("usage: probe_rema_week.py <v2-rema-1000.json> <out.json> [--offline]")
    main(args[0], args[1], "--offline" in sys.argv)
