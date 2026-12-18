"""Q1 of issue #100: why does the app `offers` call return fewer Offers than v2?

For each Chain: collect v2 Offer ids per catalog, collect app Offer ids with
several parameter sets, and explain the ids v2 has that the app call lacks by
looking each one up with the app's `offer` data key.

Usage: ETILBUDSAVIS_APP_API_KEY=... python3 probe_counts.py [out.json]
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from datetime import datetime, timezone

import tjek_clients as t

# Geohashes for a second and third location: Aarhus and Odense.
OTHER_GEOHASHES = {"aarhus": "u1zr2", "odense": "u1z7h"}


def ids(offers: list[dict]) -> set[str]:
    return {o["publicId"] for o in offers}


def main() -> None:
    out_path = sys.argv[1] if len(sys.argv) > 1 else None
    report: dict = {"probed_at": datetime.now(timezone.utc).isoformat(), "chains": {}}

    for chain, dealer in t.CHAINS.items():
        catalogs = t.v2_catalogs(dealer)
        v2_by_catalog: dict[str, set[str]] = {}
        for catalog in catalogs:
            if (catalog.get("offer_count") or 0) > 0:
                v2_by_catalog[catalog["id"]] = {o["id"] for o in t.v2_offers(catalog["id"])}
        v2_ids = set().union(*v2_by_catalog.values()) if v2_by_catalog else set()

        variants: dict[str, set[str]] = {}
        base = {"businessIds": [dealer], "hideUpcoming": False}
        base_offers = t.app_offers(base)
        variants["base (Copenhagen geohash)"] = ids(base_offers)
        base_by_publication = Counter(o.get("publicationPublicId") for o in base_offers)
        variants["hideUpcoming omitted"] = ids(t.app_offers({"businessIds": [dealer]}))
        for name, geohash in OTHER_GEOHASHES.items():
            variants[f"geohash {name}"] = ids(t.app_offers(base, geohash=geohash))
        variants["maxRadius 50 km + coordinates"] = ids(
            t.app_offers({**base, "maxRadius": 50000, "coordinates": {"latitude": 55.6761, "longitude": 12.5683}})
        )
        per_publication: set[str] = set()
        publication_counts = {}
        for catalog_id in v2_by_catalog:
            found = ids(t.app_offers({"publicationIds": [catalog_id], "hideUpcoming": False}))
            publication_counts[catalog_id] = {
                "v2": len(v2_by_catalog[catalog_id]),
                "app publicationIds": len(found),
                "app base": base_by_publication.get(catalog_id, 0),
            }
            per_publication |= found
        variants["publicationIds per v2 catalog"] = per_publication
        union = set().union(*variants.values())
        variants["union of all the above"] = union

        missing = sorted(v2_ids - union)
        lookups = t.app_read_chunked([("offer", {"publicId": i}) for i in missing]) if missing else []
        missing_detail = []
        for offer_id, record in zip(missing, lookups):
            catalog = next(c for c, s in v2_by_catalog.items() if offer_id in s)
            value = record.get("value") or {}
            missing_detail.append(
                {
                    "id": offer_id,
                    "v2_catalog": catalog,
                    "app_status": record.get("status"),
                    "app_error": record.get("error"),
                    "app_publication": value.get("publicationPublicId"),
                    "app_validFrom": value.get("validFrom"),
                    "app_visibleFrom": value.get("visibleFrom"),
                    "app_price": value.get("price"),
                    "app_name": value.get("name"),
                }
            )

        report["chains"][chain] = {
            "v2_catalogs": [
                {
                    "id": c["id"],
                    "label": c.get("label"),
                    "run_from": c["run_from"],
                    "run_till": c["run_till"],
                    "offer_count": c.get("offer_count"),
                    "fetched": len(v2_by_catalog.get(c["id"], ())),
                }
                for c in catalogs
            ],
            "v2_total": len(v2_ids),
            "app_counts": {name: len(s) for name, s in variants.items()},
            "app_only": len(union - v2_ids),
            "missing_from_app": len(missing),
            "publication_counts": publication_counts,
            "missing_by_catalog": Counter(d["v2_catalog"] for d in missing_detail),
            "missing_by_app_status": Counter(str(d["app_status"]) for d in missing_detail),
            "missing_detail": missing_detail,
        }
        summary = report["chains"][chain]
        print(chain, "v2", summary["v2_total"], summary["app_counts"], "missing", len(missing), dict(summary["missing_by_app_status"]))

    report["requests"] = t.LOG.entries
    if out_path:
        with open(out_path, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=1, default=list)


if __name__ == "__main__":
    main()
