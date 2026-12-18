"""Q1 of issue #100: why does the app `offers` call return fewer Offers than v2?

For each Chain: collect v2 Offer ids per catalog, collect app Offer ids with
several parameter sets, and explain the ids v2 has that the app call lacks by
looking each one up with the app's `offer` data key. Offers the per-Chain
call drops are checked for a name and price that it does return, and
publications only the app lists are compared with v2 by name and price.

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


def name_price(offer: dict) -> tuple[str, float]:
    return " ".join((offer.get("name") or offer.get("heading") or "").lower().split()), offer.get("price", (offer.get("pricing") or {}).get("price"))


def main() -> None:
    out_path = sys.argv[1] if len(sys.argv) > 1 else None
    report: dict = {"probed_at": datetime.now(timezone.utc).isoformat(), "chains": {}}

    for chain, dealer in t.CHAINS.items():
        catalogs = t.v2_catalogs(dealer)
        v2_by_catalog: dict[str, set[str]] = {}
        v2_offer_list: list[dict] = []
        for catalog in catalogs:
            if (catalog.get("offer_count") or 0) > 0:
                offers = t.v2_offers(catalog["id"])
                v2_offer_list.extend(offers)
                v2_by_catalog[catalog["id"]] = {o["id"] for o in offers}
        v2_ids = set().union(*v2_by_catalog.values()) if v2_by_catalog else set()

        app_ids_by_call: dict[str, set[str]] = {}
        base = {"businessIds": [dealer], "hideUpcoming": False}
        base_offers = t.app_offers(base)
        app_ids_by_call["base (Copenhagen geohash)"] = ids(base_offers)
        base_by_publication = Counter(o.get("publicationPublicId") for o in base_offers)
        app_ids_by_call["hideUpcoming omitted"] = ids(t.app_offers({"businessIds": [dealer]}))
        for name, geohash in OTHER_GEOHASHES.items():
            app_ids_by_call[f"geohash {name}"] = ids(t.app_offers(base, geohash=geohash))
        app_ids_by_call["maxRadius 50 km + coordinates"] = ids(
            t.app_offers({**base, "maxRadius": 50000, "coordinates": {"latitude": 55.6761, "longitude": 12.5683}})
        )
        per_publication: set[str] = set()
        publication_counts = {}
        base_keys = {name_price(o) for o in base_offers}
        for catalog_id in v2_by_catalog:
            publication_offers = t.app_offers({"publicationIds": [catalog_id], "hideUpcoming": False})
            found = ids(publication_offers)
            dropped = [o for o in publication_offers if o["publicId"] not in app_ids_by_call["base (Copenhagen geohash)"]]
            publication_counts[catalog_id] = {
                "v2": len(v2_by_catalog[catalog_id]),
                "app publicationIds": len(found),
                "app base": base_by_publication.get(catalog_id, 0),
                "dropped by base": len(dropped),
                "dropped, but name and price in base": sum(1 for o in dropped if name_price(o) in base_keys),
            }
            per_publication |= found
        app_ids_by_call["publicationIds per v2 catalog"] = per_publication
        union = set().union(*app_ids_by_call.values())
        app_ids_by_call["union of all the above"] = union

        # Publications the app lists that v2 does not: how many Offers match v2's by name and price.
        other_editions = {}
        v2_keys = {name_price(o) for o in v2_offer_list}
        for publication in set(base_by_publication) - set(v2_by_catalog):
            app_list = t.app_offers({"publicationIds": [publication], "hideUpcoming": False})
            other_editions[publication] = {
                "app offers": len(app_list),
                "name and price also in v2": sum(1 for o in app_list if name_price(o) in v2_keys),
                "ids also in v2": len(ids(app_list) & v2_ids),
            }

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
            "app_counts": {name: len(s) for name, s in app_ids_by_call.items()},
            "app_only": len(union - v2_ids),
            "missing_from_app": len(missing),
            "publications only the app lists": other_editions,
            "publication_counts": publication_counts,
            "missing_by_catalog": Counter(d["v2_catalog"] for d in missing_detail),
            "missing_by_app_status": Counter(str(d["app_status"]) for d in missing_detail),
            "missing_detail": missing_detail,
        }
        summary = report["chains"][chain]
        print(chain, "v2", summary["v2_total"], summary["app_counts"], "missing", len(missing), dict(summary["missing_by_app_status"]))
        print("   per v2 Circular", publication_counts)
        print("   only in the app", other_editions)

    report["requests"] = t.LOG.entries
    if out_path:
        with open(out_path, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=1, default=list)


if __name__ == "__main__":
    main()
