"""Issue #143, REMA 1000: one live week of the REMA API against Tjek v2.

Reads the whole assortment from api.digital.rema1000.dk/api/v3/products (4
requests of 1,000) and the v2 Offers that NemTilbud's Tjek adapter reads,
with the Unit Price the sync computes (from v2_unit_prices.ts). Matches every
v2 Offer to the REMA products on promotion at the same price in the same
dates, and reports the overlap, the meaning of is_advertised / is_campaign,
and whether REMA's compare_unit_price agrees with NemTilbud's Unit Price.

    npx tsx scripts/research/chains/v2_unit_prices.ts rema-1000 > v2-rema-1000.json   # from the repo root
    python3 probe_rema_week.py v2-rema-1000.json rema-week.json

Writes the REMA products (raw) to <out>.products.json, so the analysis can be
re-run offline with --offline.
"""

from __future__ import annotations

import collections
import datetime as dt
import json
import re
import sys

from matching import COPENHAGEN, local_day, word_score
from polite_http import get_json, log_summary

REMA_PRODUCTS = "https://api.digital.rema1000.dk/api/v3/products?per_page=1000&page={page}"
REMA_UNIT = {"kg": "kg", "ltr": "l", "stk": "stk"}


def fetch_products() -> list[dict]:
    products: list[dict] = []
    page = 1
    while True:
        body = get_json(REMA_PRODUCTS.format(page=page))
        products.extend(body["data"])
        if page >= body["meta"]["pagination"]["last_page"]:
            return products
        page += 1


def rema_day(value: str) -> dt.date:
    # REMA writes a Danish calendar day as midnight UTC: "2026-12-13T00:00:00+00:00".
    return dt.date.fromisoformat(value[:10])


def name_score(product: dict, title: str) -> int:
    """How well a REMA product fits a v2 title (see matching.word_score). The REMA name is the product's words;
    the text after '/' in underline ("285 GR. / EASIS") is its brand or variety. When two Offers claim one REMA
    price, the higher score wins (see main)."""
    underline = product.get("underline") or ""
    brand = underline.split("/", 1)[1] if "/" in underline else ""
    return word_score(product["name"], brand, title)


def flags(price: dict) -> str:
    return f"advertised={price['is_advertised']}, campaign={price['is_campaign']}"


def promotional(price: dict) -> bool:
    return price["is_advertised"] or price["is_campaign"]


def overlaps(price: dict, offer: dict) -> bool:
    return rema_day(price["starting_at"]) <= local_day(offer["validTo"]) and rema_day(price["ending_at"]) >= local_day(offer["validFrom"])


def same_price(price: dict, offer: dict) -> bool:
    return abs(price["price"] - offer["primaryPrice"]) < 0.005


def unit_price_check(price: dict, offer: dict) -> str:
    unit = REMA_UNIT.get(price.get("compare_unit") or "")
    value = price.get("compare_unit_price")
    if unit is None or value is None:
        return "REMA has no compare price"
    if offer["unitPriceMax"] is None:
        return "NemTilbud has no Unit Price"
    if unit != offer["standardUnit"]:
        return "different unit"
    low, high = offer["unitPriceMin"], offer["unitPriceMax"]
    if low * 0.99 - 0.01 <= value <= high * 1.01 + 0.01:
        return "inside NemTilbud's range (±1 %)"
    return "outside NemTilbud's range"


def main(v2_path: str, out_path: str, offline: bool) -> None:
    v2 = json.load(open(v2_path, encoding="utf-8"))
    if offline:
        products = json.load(open(out_path + ".products.json", encoding="utf-8"))["products"]
        fetched_at = json.load(open(out_path + ".products.json", encoding="utf-8"))["fetchedAt"]
    else:
        fetched_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        products = fetch_products()
        json.dump({"fetchedAt": fetched_at, "products": products}, open(out_path + ".products.json", "w", encoding="utf-8"), ensure_ascii=False)
    today = dt.datetime.fromisoformat(fetched_at).astimezone(COPENHAGEN).date()

    report: dict = {"remaFetchedAt": fetched_at, "v2FetchedAt": v2["fetchedAt"], "products": len(products)}

    # The REMA side: price rows and what the flags look like.
    rows = [(p, price) for p in products for price in p["prices"]]
    report["pricesPerProduct"] = dict(collections.Counter(len(p["prices"]) for p in products))
    report["flagCombinations"] = dict(collections.Counter(flags(price) for _, price in rows))
    report["avisvareLabel"] = {
        "products": sum(1 for p in products if any(label["id"] == 9001 for label in p["labels"])),
        "byFlags": dict(
            collections.Counter(
                flags(price) for p, price in rows if any(label["id"] == 9001 for label in p["labels"]) and rema_day(price["starting_at"]) <= today
            )
        ),
    }
    windows = collections.Counter(
        (flags(price), price["starting_at"][:10], price["ending_at"][:10]) for _, price in rows if promotional(price)
    )
    report["promotionalWindows"] = [
        {"flags": f, "from": a, "to": b, "prices": n} for (f, a, b), n in sorted(windows.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0]))
    ]
    future = [(p, price) for p, price in rows if rema_day(price["starting_at"]) > today]
    report["futurePrices"] = {
        "rows": len(future),
        "byFlags": dict(collections.Counter(flags(price) for _, price in future)),
        "firstDays": dict(collections.Counter(price["starting_at"][:10] for _, price in future)),
    }

    # Match each v2 Offer to REMA products on promotion at that price and in those dates.
    def candidates_for(offer: dict, by_unit_price: bool) -> list[tuple[int, dict, dict]]:
        out = []
        for p, price in rows:
            if not (promotional(price) and overlaps(price, offer)):
                continue
            if by_unit_price:
                ok = unit_price_check(price, offer).startswith("inside")
            else:
                ok = same_price(price, offer)
            score = name_score(p, offer["title"]) if ok else 0
            if score:
                out.append((score, p, price))
        return out

    found: dict[str, tuple[str | None, list[tuple[int, dict, dict]]]] = {}
    for offer in v2["offers"]:
        candidates = candidates_for(offer, by_unit_price=False)
        matched_on = "price"
        if not candidates:
            # Weighed goods (REMA: price of a nominal weight; v2: price per ½ kg) and multi-buys
            # ("3 for 35" is 11.67 a piece at REMA) differ in price; their Unit Prices still agree.
            candidates = candidates_for(offer, by_unit_price=True)
            matched_on = "unit price" if candidates else None
        found[offer["id"]] = (matched_on, candidates)

    # A REMA price that several Offers claim stays with the Offer(s) sharing the most words with it.
    best: dict[tuple[int, str], int] = {}
    for _, candidates in found.values():
        for score, p, price in candidates:
            key = (p["id"], price["starting_at"])
            best[key] = max(best.get(key, 0), score)

    matched_rows: set[tuple[int, str]] = set()
    per_offer = []
    for offer in v2["offers"]:
        matched_on, scored = found[offer["id"]]
        candidates = [(p, price) for score, p, price in scored if score == best[(p["id"], price["starting_at"])]]
        if not candidates:
            matched_on = None
        # An Offer with no promotional match may still carry REMA's ordinary price (a new low shelf price).
        regular = [
            (p, price)
            for p, price in rows
            if not candidates and not promotional(price) and overlaps(price, offer) and same_price(price, offer) and name_score(p, offer["title"])
        ]
        per_offer.append(
            {
                "id": offer["id"],
                "circular": offer["circularLabel"],
                "title": offer["title"],
                "price": offer["primaryPrice"],
                "from": local_day(offer["validFrom"]).isoformat(),
                "to": local_day(offer["validTo"]).isoformat(),
                "nemtilbudUnitPrice": [offer["unitPriceMin"], offer["unitPriceMax"], offer["standardUnit"]],
                "matchedOn": matched_on,
                "remaProducts": [
                    {
                        "id": p["id"],
                        "name": p["name"],
                        "underline": p["underline"],
                        "flags": flags(price),
                        "from": price["starting_at"][:10],
                        "to": price["ending_at"][:10],
                        "maxQuantity": price["max_quantity"],
                        "priceOverMaxQuantity": price["price_over_max_quantity"],
                        "compareUnitPrice": [price["compare_unit_price"], price["compare_unit"]],
                        "unitPriceCheck": unit_price_check(price, offer),
                        "isWeightItem": p["is_weight_item"],
                    }
                    for p, price in candidates
                ],
                "regularPriceProducts": [
                    {"id": p["id"], "name": p["name"], "underline": p["underline"], "from": price["starting_at"][:10], "to": price["ending_at"][:10]}
                    for p, price in regular
                ],
            }
        )
        matched_rows.update((p["id"], price["starting_at"]) for p, price in candidates)

    by_circular: dict[str, dict] = {}
    for entry in per_offer:
        c = by_circular.setdefault(
            entry["circular"],
            {"v2Offers": 0, "matched": 0, "matchedOnUnitPrice": 0, "matchedOnlyToPricesStartedBeforeCircular": 0, "v2Only": 0, "v2OnlyAtRegularPrice": 0, "remaProducts": 0, "matchedFlags": collections.Counter()},
        )
        c["v2Offers"] += 1
        if entry["remaProducts"]:
            c["matched"] += 1
            c["matchedOnUnitPrice"] += entry["matchedOn"] == "unit price"
            c["remaProducts"] += len(entry["remaProducts"])
            c["matchedFlags"].update(r["flags"] for r in entry["remaProducts"])
            c["matchedOnlyToPricesStartedBeforeCircular"] += all(r["from"] < entry["from"] for r in entry["remaProducts"])
        else:
            c["v2Only"] += 1
            c["v2OnlyAtRegularPrice"] += bool(entry["regularPriceProducts"])
    for c in by_circular.values():
        c["matchedFlags"] = dict(c["matchedFlags"])
    report["byCircular"] = by_circular

    # REMA-only: promotional prices live in the v2 Circulars' dates that no v2 Offer took.
    week_from = min(local_day(o["validFrom"]) for o in v2["offers"])
    week_to = max(local_day(o["validTo"]) for o in v2["offers"])
    live_promotional = [
        (p, price)
        for p, price in rows
        if promotional(price) and rema_day(price["starting_at"]) <= week_to and rema_day(price["ending_at"]) >= week_from
    ]
    rema_only = [(p, price) for p, price in live_promotional if (p["id"], price["starting_at"]) not in matched_rows]
    report["remaPromotional"] = {
        "window": [week_from.isoformat(), week_to.isoformat()],
        "rows": len(live_promotional),
        "matchedToV2": len(live_promotional) - len(rema_only),
        "remaOnly": len(rema_only),
        "byFlags": {
            f: {
                "rows": sum(1 for _, price in live_promotional if flags(price) == f),
                "remaOnly": sum(1 for _, price in rema_only if flags(price) == f),
            }
            for f in sorted({flags(price) for _, price in live_promotional})
        },
    }
    # What the flags mean: batch items ("Partivare", sold while stocks last) and how long the price runs.
    report["flagMeaning"] = {
        f: {
            "rows": sum(1 for _, price in live_promotional if flags(price) == f),
            "isBatchItem": sum(1 for p, price in live_promotional if flags(price) == f and p["is_batch_item"]),
            "endsAfter60Days": sum(
                1 for _, price in live_promotional if flags(price) == f and (rema_day(price["ending_at"]) - rema_day(price["starting_at"])).days > 60
            ),
            "matchedV2TextSaysPartivare": sum(
                1
                for e in per_offer
                for r in e["remaProducts"]
                if r["flags"] == f and "partivare" in (next(o["description"] or "" for o in v2["offers"] if o["id"] == e["id"])).lower()
            ),
            "matchLinks": sum(1 for e in per_offer for r in e["remaProducts"] if r["flags"] == f),
        }
        for f in sorted({flags(price) for _, price in live_promotional})
    }
    # Q3: per-product pack size and Unit Price on the promotional prices.
    size_pattern = re.compile(r"^\s*\d+(?:[.,]\d+)?\s*(GR|KG|ML|CL|LTR|STK|PK)\.?", re.IGNORECASE)
    report["sizeFields"] = {
        "promotionalRows": len(live_promotional),
        "withCompareUnitPrice": sum(1 for _, price in live_promotional if price["compare_unit_price"] is not None),
        "compareUnits": dict(collections.Counter(price["compare_unit"] for _, price in live_promotional)),
        "underlineStartsWithSize": sum(1 for p, _ in live_promotional if size_pattern.match(p["underline"] or "")),
        "isWeightItem": sum(1 for p, _ in live_promotional if p["is_weight_item"]),
        "withMaxQuantity": sum(1 for _, price in live_promotional if price["max_quantity"]),
        "withDeposit": sum(1 for _, price in live_promotional if price["deposit"]),
    }
    # The #100 variant question at the source: does each alternative get its own size and Unit Price?
    alternatives = [e for e in per_offer if re.search(r"\beller\b", e["title"]) and "med eller uden" not in e["title"]]
    report["alternativeOffers"] = {
        "v2": len(alternatives),
        "matched": sum(1 for e in alternatives if e["remaProducts"]),
        "with2OrMoreRemaProducts": sum(1 for e in alternatives if len({r["id"] for r in e["remaProducts"]}) >= 2),
        "with2OrMoreDistinctCompareUnitPrices": sum(1 for e in alternatives if len({tuple(r["compareUnitPrice"]) for r in e["remaProducts"]}) >= 2),
    }
    report["remaOnlyExamples"] = [
        {"name": p["name"], "underline": p["underline"], "price": price["price"], "flags": flags(price), "from": price["starting_at"][:10], "to": price["ending_at"][:10]}
        for p, price in rema_only
    ]

    # Only Offers matched on price: those matched on Unit Price agree by construction.
    price_matched = [e for e in per_offer if e["matchedOn"] == "price"]
    checks = collections.Counter(r["unitPriceCheck"] for e in price_matched for r in e["remaProducts"])
    report["unitPriceChecks"] = dict(checks)
    offer_checks = collections.Counter()
    for e in price_matched:
        if e["remaProducts"]:
            results = {r["unitPriceCheck"] for r in e["remaProducts"]}
            offer_checks["all inside" if results == {"inside NemTilbud's range (±1 %)"} else "some not inside"] += 1
    report["unitPriceChecksPerOffer"] = dict(offer_checks)
    report["unitPriceOutside"] = [
        {"title": e["title"], "price": e["price"], "nemtilbud": e["nemtilbudUnitPrice"], "rema": [(r["name"], r["underline"], r["compareUnitPrice"]) for r in e["remaProducts"] if not r["unitPriceCheck"].startswith("inside")]}
        for e in price_matched
        if any(not r["unitPriceCheck"].startswith("inside") for r in e["remaProducts"])
    ]
    report["maxQuantityAgreesWithText"] = dict(
        collections.Counter(
            "stated in v2 text" if r["maxQuantity"] and re.search(rf"flere end {r['maxQuantity']} stk", next(o["description"] or "" for o in v2["offers"] if o["id"] == e["id"])) else ("no max_quantity" if not r["maxQuantity"] else "not in v2 text")
            for e in per_offer
            for r in e["remaProducts"]
        )
    )
    report["v2Only"] = [
        {"circular": e["circular"], "title": e["title"], "price": e["price"], "regularPriceProducts": [r["name"] for r in e["regularPriceProducts"]]}
        for e in per_offer
        if not e["remaProducts"]
    ]
    report["offers"] = per_offer
    report["http"] = log_summary()

    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    summary = {k: report[k] for k in ("remaFetchedAt", "v2FetchedAt", "products", "pricesPerProduct", "flagCombinations", "avisvareLabel", "futurePrices", "byCircular", "remaPromotional", "flagMeaning", "sizeFields", "alternativeOffers", "unitPriceChecks", "unitPriceChecksPerOffer", "maxQuantityAgreesWithText", "http")}
    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--offline"]
    if len(args) != 2:
        sys.exit("usage: probe_rema_week.py <v2-rema-1000.json> <out.json> [--offline]")
    main(args[0], args[1], "--offline" in sys.argv)
