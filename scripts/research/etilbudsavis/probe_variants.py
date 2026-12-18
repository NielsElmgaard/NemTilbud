"""Q2, Q3 and Q5 of issue #100: variant coverage and per-variant Unit Price.

Does what a daily sync would: read every v2 Circular and Offer for the five
Chains, then ask the app API for `offerProducts` and `offer` of every Offer in
batches. Writes a snapshot (Offer -> variants with image hash) that
probe_hash_stability.py compares with a later snapshot, and the request log.

Usage: ETILBUDSAVIS_APP_API_KEY=... python3 probe_variants.py snapshot.json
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
ALTERNATIVE_SPLIT = re.compile(r"\s*,\s*|\s+eller\s+", re.IGNORECASE)
DESCRIPTION_UNIT_PRICE = re.compile(r"pr\.?\s*(kg|l|ltr|liter|stk)\.?\s*(max\.?|min\.?)?\s*([\d.,]+)(?:\s*-\s*([\d.,]+))?", re.IGNORECASE)


def is_alternative(title: str) -> bool:
    return re.search(r"\beller\b", title, re.IGNORECASE) is not None and "med eller uden" not in title.lower()


def alternative_parts(title: str) -> int:
    return len([p for p in ALTERNATIVE_SPLIT.split(title) if p.strip()])


def da_number(text: str) -> float:
    return float(text.replace(".", "").replace(",", ".")) if "," in text else float(text)


def description_unit_prices(description: str | None) -> list[float]:
    if not description:
        return []
    found = []
    for match in DESCRIPTION_UNIT_PRICE.finditer(description):
        for group in (match.group(3), match.group(4)):
            if group:
                try:
                    found.append(da_number(group.rstrip(".")))
                except ValueError:
                    pass
    return found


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
        offers: list[dict] = []
        for catalog in t.v2_catalogs(dealer):
            if (catalog.get("offer_count") or 0) > 0:
                offers.extend(t.v2_offers(catalog["id"]))
        ids = [o["id"] for o in offers]
        products = t.app_read_chunked([("offerProducts", {"publicId": i}) for i in ids], BATCH)
        details = t.app_read_chunked([("offer", {"publicId": i}) for i in ids], BATCH)

        c: Counter = Counter()
        unit_symbols: Counter = Counter()
        for offer, product_record, detail_record in zip(offers, products, details):
            title = (offer.get("heading") or "").strip()
            variants = product_record.get("value") if product_record.get("status") == "success" else None
            detail = detail_record.get("value") if detail_record.get("status") == "success" else {}
            variants = variants or []
            size = (offer.get("quantity") or {}).get("size") or {}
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
                c[f"app {flag} set"] += (detail or {}).get(flag) is not None
            if alternative and variants:
                parts = alternative_parts(title)
                c["alternative: variants == parts"] += len(variants) == parts
                c["alternative: distinct variants == parts"] += len(distinct) == parts
                c["alternative: variants > parts"] += len(variants) > parts
                c["alternative: variants < parts"] += len(variants) < parts
            v2_unit = V2_TO_BASE.get((((offer.get("quantity") or {}).get("unit") or {}).get("symbol") or ""))
            for v in variants:
                unit_symbols[v.get("unitSymbol")] += 1
                c["variants"] += 1
                conversion = TO_BASE.get(v.get("unitSymbol") or "")
                if not (conversion and v.get("unitSize")):
                    continue
                c["variants with a size"] += 1
                if v2_unit and v2_unit[0] == conversion[0] and size.get("from") is not None:
                    c["variants comparable with the v2 size range"] += 1
                    low = size["from"] * v2_unit[1] * 0.999
                    high = (size.get("to") or size["from"]) * v2_unit[1] * 1.001
                    c["variants inside the v2 size range"] += low <= v.get("unitSize") * conversion[1] <= high

            # Per-variant Unit Price against the app's unitPrice (the max) and the description.
            pieces = ((offer.get("quantity") or {}).get("pieces") or {}).get("from") or 1
            price = (offer.get("pricing") or {}).get("price")
            computed = [variant_unit_price(price, pieces, v) for v in variants] if price is not None else []
            computed = [x for x in computed if x]
            check = None
            if computed:
                c["variants with computable unit price (offers)"] += 1
                bases = {b for b, _ in computed}
                values = [v for _, v in computed]
                app_unit = (detail or {}).get("unitPrice")
                app_base = (detail or {}).get("baseUnit")
                described = description_unit_prices(offer.get("description"))
                check = {"min": min(values), "max": max(values), "base": sorted(bases)}
                if app_unit is not None and app_base in bases:
                    c["unit price: app comparable"] += 1
                    c["unit price: computed max == app unitPrice (±0.5%)"] += abs(max(values) - app_unit) <= 0.005 * app_unit
                if described:
                    c["unit price: description comparable"] += 1
                    c["unit price: computed max == description max (±0.01)"] += abs(max(values) - max(described)) <= 0.01 + 0.005 * max(described)
                    c["unit price: computed min == description min (±0.01)"] += abs(min(values) - min(described)) <= 0.01 + 0.005 * min(described)

            snapshot["offers"][offer["id"]] = {
                "chain": chain,
                "catalog": offer.get("catalog_id"),
                "title": title,
                "description": offer.get("description"),
                "price": price,
                "pieces": pieces,
                "size": size,
                "unit": ((offer.get("quantity") or {}).get("unit") or {}).get("symbol"),
                "app_unitPrice": (detail or {}).get("unitPrice"),
                "app_baseUnit": (detail or {}).get("baseUnit"),
                "app_membershipPrice": (detail or {}).get("membershipPrice"),
                "app_appPrice": (detail or {}).get("appPrice"),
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
        stats[chain] = dict(c)
        stats[chain]["unit symbols"] = dict(unit_symbols)
        print(chain, json.dumps(stats[chain], ensure_ascii=False))

    snapshot["stats"] = stats
    snapshot["requests"] = t.LOG.entries
    snapshot["elapsed_seconds"] = round(time.monotonic() - started, 1)
    statuses = Counter((e["surface"], e["status"]) for e in t.LOG.entries)
    print("requests", dict(statuses), "elapsed", snapshot["elapsed_seconds"])
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(snapshot, handle, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
