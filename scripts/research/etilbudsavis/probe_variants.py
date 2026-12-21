"""Q2, Q3 and Q5 of issue #100: variant coverage and per-variant Unit Price.

Does what a daily sync would: read every v2 Circular and Offer for the five
Chains, then ask the app API for `offerProducts` and `offer` of every Offer in
batches. Also measures coverage on publications the app lists but v2 does not
(365discount's second edition). Writes the full output with the request log,
and next to it `<name>.variants.json`: the Offers with variants, which
probe_hash_stability.py compares with a later snapshot.

"Variant" is the API's word (eTilbudsavis "Varianter"): a product in Tjek's
catalogue that the Offer covers. It is not the glossary's Alternative Offer.

Usage: ETILBUDSAVIS_APP_API_KEY=... python3 probe_variants.py full.json
"""

from __future__ import annotations

import json
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone

import tjek_clients as t

BATCH = 40
HASH_RE = re.compile(r"product-([0-9a-f]{32})")
# Factor from a variant's unitSymbol to the base unit the app quotes unitPrice in.
TO_BASE = {
    "gram": ("kilogram", 0.001),
    "kilogram": ("kilogram", 1.0),
    "milliliter": ("liter", 0.001),
    "centiliter": ("liter", 0.01),
    "liter": ("liter", 1.0),
    "piece": ("piece", 1.0),
}
# v2 quantity.unit.symbol to the same base units.
V2_TO_BASE = {"g": ("kilogram", 0.001), "kg": ("kilogram", 1.0), "ml": ("liter", 0.001), "cl": ("liter", 0.01), "l": ("liter", 1.0)}
# A comma lists alternatives unless it is a decimal comma ("1,8 kg", "3,5%").
ALTERNATIVE_SPLIT = re.compile(r"\s*(?<!\d),\s*|\s*,(?!\d)\s*|\s+eller\s+", re.IGNORECASE)
_NUMBER = r"(\d[\d.,]*\d|\d)"
_PER_UNIT = r"pr\.?\s*(?:kg|l|ltr|liter)\b\.?"
# Netto: "Pr. kg max. 22,50", "Pr. kg 12,00". REMA 1000: "Max. 83.33 pr. kg", "35.00 pr. kg".
DESCRIPTION_UNIT_PRICE = [
    re.compile(_PER_UNIT + r"\s*(max\.?|min\.?)?\s*" + _NUMBER + r"(?:\s*-\s*" + _NUMBER + r")?", re.IGNORECASE),
    re.compile(r"(max\.?|min\.?)?\s*" + _NUMBER + r"(?:\s*-\s*" + _NUMBER + r")?\s*" + _PER_UNIT, re.IGNORECASE),
]


def is_alternative(title: str) -> bool:
    return re.search(r"\beller\b", title, re.IGNORECASE) is not None and "med eller uden" not in title.lower()


def alternative_parts(title: str) -> int:
    return len([p for p in ALTERNATIVE_SPLIT.split(title) if p.strip()])


def price_number(text: str) -> float:
    """Danish "1.299,50" and "22,50", and REMA 1000's "83.33"; a dot before three digits groups thousands."""
    if "," in text:
        return float(text.replace(".", "").replace(",", "."))
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", text):
        return float(text.replace(".", ""))
    return float(text)


def described_unit_price(description: str | None) -> tuple[float | None, float | None] | None:
    """The (min, max) Unit Price the description states; "max. X" states only the max."""
    if not description:
        return None
    for pattern in DESCRIPTION_UNIT_PRICE:
        match = pattern.search(description)
        if not match:
            continue
        qualifier, first, second = match.groups()
        low, high = price_number(first), price_number(second) if second else None
        if high is not None:
            return low, high
        if qualifier and qualifier.lower().startswith("max"):
            return None, low
        if qualifier and qualifier.lower().startswith("min"):
            return low, None
        return low, low
    return None


def close(a: float, b: float) -> bool:
    return abs(a - b) <= 0.01 + 0.005 * b


def variant_unit_price(price: float, pieces: int, variant: dict) -> tuple[str, float] | None:
    conversion = TO_BASE.get(variant.get("unitSymbol") or "")
    size = variant.get("unitSize")
    if not conversion or not size:
        return None
    base, factor = conversion
    return base, price / (size * factor * max(pieces, 1))


def main() -> None:
    out_path = sys.argv[1]
    started = time.monotonic()
    snapshot: dict = {"probed_at": datetime.now(timezone.utc).isoformat(), "offers": {}}
    stats: dict = {}

    for chain, dealer in t.CHAINS.items():
        catalog_ids, offers = t.v2_chain_offers(dealer)
        ids = [o["id"] for o in offers]
        products = t.app_read_chunked([("offerProducts", {"publicId": i}) for i in ids], BATCH)
        details = t.app_read_chunked([("offer", {"publicId": i}) for i in ids], BATCH)

        c: Counter = Counter()
        unit_symbols: Counter = Counter()
        for offer, product_record, detail_record in zip(offers, products, details):
            title = (offer.get("heading") or "").strip()
            variants = product_record.get("value") if product_record.get("status") == "success" else None
            detail = (detail_record.get("value") if detail_record.get("status") == "success" else None) or {}
            variants = variants or []
            quantity = offer.get("quantity") or {}
            size = quantity.get("size") or {}
            has_range = size.get("from") is not None and size.get("to") is not None and size["from"] != size["to"]
            alternative = is_alternative(title)
            distinct = {(v.get("name"), v.get("unitSize"), v.get("unitSymbol")) for v in variants}

            c["offers"] += 1
            c[f"offerProducts {product_record.get('status')}"] += 1
            c[">=1 variant"] += len(variants) >= 1
            c[">=2 variants"] += len(variants) >= 2
            c["has duplicate variants"] += len(distinct) < len(variants)
            c["alternative (eller)"] += alternative
            c["alternative with >=1 variant"] += alternative and len(variants) >= 1
            c["alternative with >=2 variants"] += alternative and len(variants) >= 2
            c["size range"] += has_range
            c["size range with >=2 variants"] += has_range and len(variants) >= 2
            c["size range with >=2 distinct sizes"] += has_range and len({v.get("unitSize") for v in variants}) >= 2
            for flag in ("membershipPrice", "appPrice", "unitPrice", "departmentSlug"):
                c[f"app {flag} set"] += detail.get(flag) is not None
            if alternative and variants:
                parts = alternative_parts(title)
                c["alternative: variants == parts"] += len(variants) == parts
                c["alternative: distinct variants == parts"] += len(distinct) == parts
                c["alternative: variants > parts"] += len(variants) > parts
                c["alternative: variants < parts"] += len(variants) < parts
            v2_unit_symbol = (quantity.get("unit") or {}).get("symbol")
            v2_unit = V2_TO_BASE.get(v2_unit_symbol or "")
            for v in variants:
                unit_symbols[v.get("unitSymbol")] += 1
                c["variants"] += 1
                conversion = TO_BASE.get(v.get("unitSymbol") or "")
                if not (conversion and v.get("unitSize")):
                    continue
                c["variants with a size in a known unit"] += 1
                if v2_unit and v2_unit[0] == conversion[0] and size.get("from") is not None:
                    c["variants comparable with the v2 size range"] += 1
                    low = size["from"] * v2_unit[1] * 0.999
                    high = (size.get("to") or size["from"]) * v2_unit[1] * 1.001
                    c["variants inside the v2 size range"] += low <= v.get("unitSize") * conversion[1] <= high

            # Per-variant Unit Price against the app's unitPrice (the max) and the description.
            pieces = (quantity.get("pieces") or {}).get("from") or 1
            price = (offer.get("pricing") or {}).get("price")
            computed = [variant_unit_price(price, pieces, v) for v in variants] if price is not None else []
            computed = [x for x in computed if x]
            check = None
            if computed:
                c["variants with computable unit price (offers)"] += 1
                bases = {b for b, _ in computed}
                values = [v for _, v in computed]
                app_unit = detail.get("unitPrice")
                app_base = detail.get("baseUnit")
                described = described_unit_price(offer.get("description"))
                check = {"min": min(values), "max": max(values), "base": sorted(bases), "described": described}
                if app_unit is not None and app_base in bases:
                    c["unit price: app comparable"] += 1
                    c["unit price: computed max == app unitPrice (±0.5%)"] += abs(max(values) - app_unit) <= 0.005 * app_unit
                if described and described[1] is not None:
                    c["unit price: description states a max"] += 1
                    c["unit price: computed max == description max (±0.5%)"] += close(max(values), described[1])
                if described and described[0] is not None:
                    c["unit price: description states a min"] += 1
                    c["unit price: computed min == description min (±0.5%)"] += close(min(values), described[0])

            snapshot["offers"][offer["id"]] = {
                "chain": chain,
                "catalog": offer.get("catalog_id"),
                "title": title,
                "description": offer.get("description"),
                "price": price,
                "pieces": pieces,
                "size": size,
                "unit": v2_unit_symbol,
                "app_unitPrice": detail.get("unitPrice"),
                "app_baseUnit": detail.get("baseUnit"),
                "app_membershipPrice": detail.get("membershipPrice"),
                "app_appPrice": detail.get("appPrice"),
                "computed_unit_price": check,
                "variants": [
                    {
                        "name": v.get("name"),
                        "unitSize": v.get("unitSize"),
                        "unitSymbol": v.get("unitSymbol"),
                        "hash": (HASH_RE.search(v.get("image") or "") or [None, None])[1],
                    }
                    for v in variants
                ],
            }
        # Publications the app lists for the Chain that v2 does not (365discount's second edition).
        app_only: dict[str, dict] = {}
        for publication in t.app_value("relatedPublications", {"businessId": dealer}):
            if publication["id"] in catalog_ids:
                continue
            app_offers = t.app_offers({"publicationIds": [publication["id"]], "hideUpcoming": False})
            lines = t.app_read_chunked([("offerProducts", {"publicId": o["publicId"]}) for o in app_offers], BATCH)
            lengths = [len(line.get("value") or []) for line in lines]
            app_only[publication["id"]] = {
                "label": publication.get("label"),
                "offers": len(app_offers),
                ">=1 variant": sum(n >= 1 for n in lengths),
                ">=2 variants": sum(n >= 2 for n in lengths),
            }

        stats[chain] = dict(c)
        stats[chain]["publications only the app lists"] = app_only
        stats[chain]["unit symbols"] = dict(unit_symbols)
        print(chain, json.dumps(stats[chain], ensure_ascii=False))

    snapshot["stats"] = stats
    snapshot["requests"] = t.LOG.entries
    snapshot["elapsed_seconds"] = round(time.monotonic() - started, 1)
    statuses = Counter((e["surface"], e["status"]) for e in t.LOG.entries)
    print("requests", dict(statuses), "elapsed", snapshot["elapsed_seconds"])
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(snapshot, handle, ensure_ascii=False, indent=1)
    variants_only = {
        "probed_at": snapshot["probed_at"],
        "offers": {
            offer_id: {key: offer[key] for key in ("chain", "catalog", "title", "variants")}
            for offer_id, offer in snapshot["offers"].items()
            if offer["variants"]
        },
    }
    with open(out_path.removesuffix(".json") + ".variants.json", "w", encoding="utf-8") as handle:
        json.dump(variants_only, handle, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
