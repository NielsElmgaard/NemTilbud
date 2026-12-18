"""Issue #143, MENY: the iPaper flipbook behind meny.dk's tilbudsavis against Tjek v2.

Reads ugensavis.meny.dk (one request) and the "enrichment" chunks its page
links to (signed CDN URLs embedded in the page; 3–4 requests). An enrichment
is a hotspot on a page: type 13 is a shop item (EAN, name, price, and a
description with pack size and printed Unit Price), type 6 a link with only a
title. Matches shop items to the v2 Offers NemTilbud's Tjek adapter reads (from
v2_unit_prices.ts) on price and words, and checks the printed Unit Price
against NemTilbud's.

    python3 probe_meny_ipaper.py /tmp/v2-meny.json meny-ipaper.json

"Shop item" is iPaper's word for a row; it is not a NemTilbud Offer or Product.
"""

from __future__ import annotations

import collections
import datetime as dt
import html
import json
import re
import sys

from matching import fold, in_unit_price_range, is_alternative_offer, same_price, word_score
from polite_http import get, get_json, log_summary

FLIPBOOK = "https://ugensavis.meny.dk/"
# "(Literpris 13,90)", "(Kg pris 79,90)", "(Max. kg pris 99,50)", "(Literpris v/30 stk. 10,10)"
UNIT_PRICE = re.compile(
    r"\((?:max\.?\s*)?(kilopris|kg\.?\s*pris|literpris|liter\s*pris|stk\.?\s*pris|pr\.?\s*stk\.?)(?:\s*v/\d+\s*stk\.?)?\s*(?:max\.?\s*)?(\d{1,3}(?:\.\d{3})+,\d+|\d+[.,]\d+|\d+)",
    re.IGNORECASE,
)
INSIDE = "inside NemTilbud's range (±1 %)"
PACK_SIZE = re.compile(r"\.\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|cl|l|stk)\b", re.IGNORECASE)


def printed_unit_price(desc: str) -> tuple[float, str] | None:
    match = UNIT_PRICE.search(desc or "")
    if not match:
        return None
    kind = match.group(1).lower()
    unit = "kg" if kind.startswith(("kilo", "kg")) else "l" if kind.startswith("liter") else "stk"
    number = match.group(2)
    if "," in number:  # Danish: "1.299,00" or "13,90"
        number = number.replace(".", "").replace(",", ".")
    return float(number), unit


def main(v2_path: str, out_path: str) -> None:
    v2 = json.load(open(v2_path, encoding="utf-8"))
    fetched_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    status, body = get(FLIPBOOK, accept="text/html")
    if status != 200:
        raise RuntimeError(f"{FLIPBOOK}: HTTP {status}")
    page = body.decode("utf-8", "replace")
    chunk_urls = json.loads(re.search(r'"chunkUrls":(\{[^}]*\})', page).group(1))
    title = re.search(r"<title>([^<]*)</title>", page)

    enrichments = []
    for url in chunk_urls.values():
        enrichments.extend(get_json(url)["enrichments"])

    items = [e for e in enrichments if e.get("type") == 13]
    report: dict = {
        "fetchedAt": fetched_at,
        "v2FetchedAt": v2["fetchedAt"],
        "flipbookTitle": html.unescape(title.group(1)).strip() if title else None,
        "chunks": len(chunk_urls),
        # The page signs each chunk URL; when do the signatures run out?
        "chunkUrlsExpire": sorted(
            {dt.datetime.fromtimestamp(int(m.group(1)), dt.timezone.utc).isoformat(timespec="minutes") for u in chunk_urls.values() if (m := re.search(r"expires=(\d+)", u))}
        ),
        "enrichmentTypes": dict(collections.Counter(e.get("type") for e in enrichments)),
        "shopItems": len(items),
        "shopItemsWithEan13": sum(1 for e in items if re.fullmatch(r"\d{13}", str(e.get("productId") or ""))),
        "shopItemsWithPrice": sum(1 for e in items if isinstance(e.get("price"), (int, float))),
        "shopItemsWithPrintedUnitPrice": sum(1 for e in items if printed_unit_price(e.get("desc"))),
        "shopItemsWithPackSize": sum(1 for e in items if PACK_SIZE.search(e.get("desc") or "")),
        "shopItemsNamingAnOfferInParentheses": sum(1 for e in items if re.search(r"\(.+\)\s*$", e.get("name") or "")),
        "titleHotspots": sum(1 for e in enrichments if e.get("type") == 6),
    }

    # Link each shop item to v2 Offers. Most item names end in the Offer's title in parentheses
    # ("Kims Meny Chips (Kims Meny Chips eller Franske Kartofler)"): link on that title and the price. Otherwise
    # fall back to price and a shared word, keeping the Offers that share the most words.
    by_title: dict[str, list[dict]] = collections.defaultdict(list)
    for o in v2["offers"]:
        by_title[fold(o["title"]).strip()].append(o)

    def item_price(e: dict) -> float | None:
        return e["price"] if isinstance(e.get("price"), (int, float)) else None

    links: dict[int, tuple[str, list[dict]]] = {}
    for e in items:
        name = e.get("name") or ""
        parenthesised = re.search(r"\(([^()]+)\)\s*$", name)
        titled = [o for o in by_title.get(fold(parenthesised.group(1)).strip(), []) if same_price(item_price(e), o)] if parenthesised else []
        if titled:
            links[e["id"]] = ("title", titled)
            continue
        scored = [(word_score(name, "", o["title"]), o) for o in v2["offers"] if same_price(item_price(e), o)]
        best = max((score for score, _ in scored), default=0)
        if best:
            links[e["id"]] = ("words", [o for score, o in scored if score == best])

    # The printed Unit Price against NemTilbud's, against the first Offer each item links to.
    def unit_price_check(e: dict) -> str:
        offer = links[e["id"]][1][0]
        printed = printed_unit_price(e.get("desc"))
        if printed is None:
            return "no printed Unit Price"
        if offer["unitPriceMax"] is None or offer["standardUnit"] != printed[1]:
            return "NemTilbud has none or another unit"
        return INSIDE if in_unit_price_range(printed[0], offer) else "outside NemTilbud's range"

    linked_items = [e for e in items if e["id"] in links]
    checks = collections.Counter(unit_price_check(e) for e in linked_items)

    # The #100 variant question at the source: items per Offer, and Alternative Offers whose items differ in size.
    items_by_offer: dict[str, list[dict]] = collections.defaultdict(list)
    for e in items:
        for o in links.get(e["id"], (None, []))[1]:
            items_by_offer[o["id"]].append(e)
    alternatives = [o for o in v2["offers"] if is_alternative_offer(o["title"])]

    def sizes(es: list[dict]) -> set[str]:
        return {m.group(0).lower() for m in (PACK_SIZE.search(e.get("desc") or "") for e in es) if m}

    report["alternativeOffers"] = {
        "v2": len(alternatives),
        "withItems": sum(1 for o in alternatives if items_by_offer.get(o["id"])),
        "with2OrMoreItems": sum(1 for o in alternatives if len(items_by_offer.get(o["id"], [])) >= 2),
        "with2OrMoreDistinctSizes": sum(1 for o in alternatives if len(sizes(items_by_offer.get(o["id"], []))) >= 2),
    }
    report["itemsPerMatchedOffer"] = dict(sorted(collections.Counter(len(v) for v in items_by_offer.values()).items()))
    report["shopItemsLinked"] = dict(collections.Counter(how for how, _ in links.values()))
    report["shopItemsNotLinked"] = [{k: e.get(k) for k in ("name", "desc", "price")} for e in items if e["id"] not in links]
    report["v2Offers"] = len(v2["offers"])
    report["v2OffersWithItems"] = len(items_by_offer)
    report["v2OffersWithoutItems"] = [o["title"] for o in v2["offers"] if o["id"] not in items_by_offer]
    report["unitPriceChecks"] = dict(checks)
    report["unitPriceOutside"] = [
        {"item": e.get("desc"), "price": e.get("price"), "offer": offer["title"], "nemtilbud": [offer[k] for k in ("unitPriceMin", "unitPriceMax", "standardUnit")]}
        for e in linked_items
        if unit_price_check(e) == "outside NemTilbud's range"
        for offer in [links[e["id"]][1][0]]
    ]
    report["unitPriceOtherUnit"] = [
        {"item": e.get("desc"), "offer": offer["title"], "nemtilbud": [offer[k] for k in ("unitPriceMin", "unitPriceMax", "standardUnit")]}
        for e in linked_items
        if unit_price_check(e) == "NemTilbud has none or another unit"
        for offer in [links[e["id"]][1][0]]
    ]
    report["examples"] = [{k: e.get(k) for k in ("productId", "name", "desc", "price")} for e in items[:8]]
    report["v2Circulars"] = v2["circulars"]
    report["http"] = log_summary()
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: probe_meny_ipaper.py <v2-meny.json> <out.json>")
    main(sys.argv[1], sys.argv[2])
