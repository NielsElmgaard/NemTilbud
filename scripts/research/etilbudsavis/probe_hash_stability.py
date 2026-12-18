"""Q4 of issue #100: is the image hash (`product-<hash>`) usable as a product key?

With one snapshot from probe_variants.py: checks the hash against names and
sizes inside the snapshot, across Chains, and across the two weeks' Circulars
that are live at once. With two snapshots: also compares them by hash and by
(name, size).

`offerProducts` is empty once an Offer has expired (probed 2026-12-18), so a
check across weeks needs snapshots taken while each week is live.

Usage: python3 probe_hash_stability.py snapshot-a.json [snapshot-b.json]
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict


def variants(snapshot: dict):
    for offer_id, offer in snapshot["offers"].items():
        for v in offer["variants"]:
            if v["hash"]:
                yield offer_id, offer, v


def norm(name: str | None) -> str:
    return " ".join((name or "").lower().split())


def within(snapshot: dict) -> dict:
    names_by_hash: dict[str, set] = defaultdict(set)
    sizes_by_hash: dict[str, set] = defaultdict(set)
    chains_by_hash: dict[str, set] = defaultdict(set)
    catalogs_by_hash: dict[str, set] = defaultdict(set)
    offers_by_hash: dict[str, set] = defaultdict(set)
    hashes_by_key: dict[tuple, set] = defaultdict(set)
    duplicates = {"pairs": 0, "same hash": 0}
    total = 0
    for offer_id, offer, v in variants(snapshot):
        total += 1
        h = v["hash"]
        names_by_hash[h].add(norm(v["name"]))
        sizes_by_hash[h].add((v["unitSize"], v["unitSymbol"]))
        chains_by_hash[h].add(offer["chain"])
        catalogs_by_hash[h].add((offer["chain"], offer["catalog"]))
        offers_by_hash[h].add(offer_id)
        hashes_by_key[variant_key(v)].add(h)
    for offer in snapshot["offers"].values():
        seen: dict[tuple, str | None] = {}
        for v in offer["variants"]:
            key = variant_key(v)
            if key in seen:
                duplicates["pairs"] += 1
                duplicates["same hash"] += seen[key] == v["hash"]
            else:
                seen[key] = v["hash"]

    multi_catalog = {h for h, cats in catalogs_by_hash.items() if len({c for _, c in cats}) > 1}
    circular_pairs: dict[str, int] = defaultdict(int)
    for h in multi_catalog:
        circular_pairs[" + ".join(f"{chain}:{catalog}" for chain, catalog in sorted(catalogs_by_hash[h]))] += 1
    return {
        "variants with a hash": total,
        "variants without a hash": sum(1 for o in snapshot["offers"].values() for v in o["variants"] if not v["hash"]),
        "distinct hashes": len(names_by_hash),
        "hashes with >1 name": sum(1 for s in names_by_hash.values() if len(s) > 1),
        "hashes with >1 size": sum(1 for s in sizes_by_hash.values() if len(s) > 1),
        "hashes on >1 Offer": sum(1 for s in offers_by_hash.values() if len(s) > 1),
        "hashes in >1 Circular": len(multi_catalog),
        "hashes in >1 Circular, by Circulars": dict(sorted(circular_pairs.items(), key=lambda kv: -kv[1])),
        "hashes in >1 Chain": sum(1 for s in chains_by_hash.values() if len(s) > 1),
        "(name, size) keys": len(hashes_by_key),
        "(name, size) keys with >1 hash": sum(1 for s in hashes_by_key.values() if len(s) > 1),
        "duplicate variants in one Offer": duplicates,
        "examples: hash with >1 name": [sorted(s) for s in names_by_hash.values() if len(s) > 1][:8],
        "examples: hash in >1 Chain": [
            (sorted(names_by_hash[h]), sorted(chains_by_hash[h])) for h, s in chains_by_hash.items() if len(s) > 1
        ][:8],
    }


def variant_key(v: dict) -> tuple:
    return norm(v["name"]), v["unitSize"], v["unitSymbol"]


def index(snapshot: dict) -> tuple[dict[str, set], dict[tuple, set]]:
    """(name, size) keys per hash, and hashes per (name, size) key."""
    keys_by_hash: dict[str, set] = defaultdict(set)
    hashes_by_key: dict[tuple, set] = defaultdict(set)
    for _, _, v in variants(snapshot):
        keys_by_hash[v["hash"]].add(variant_key(v))
        hashes_by_key[variant_key(v)].add(v["hash"])
    return keys_by_hash, hashes_by_key


def between(a: dict, b: dict) -> dict:
    a_by_hash, a_by_key = index(a)
    b_by_hash, b_by_key = index(b)
    shared_hashes = a_by_hash.keys() & b_by_hash.keys()
    shared_keys = a_by_key.keys() & b_by_key.keys()
    return {
        "hashes in A": len(a_by_hash),
        "hashes in B": len(b_by_hash),
        "hashes in both": len(shared_hashes),
        "hashes in both with same name and size": sum(1 for h in shared_hashes if a_by_hash[h] == b_by_hash[h]),
        "(name, size) keys in both": len(shared_keys),
        "(name, size) keys in both with the same hash set": sum(1 for k in shared_keys if a_by_key[k] == b_by_key[k]),
        "(name, size) keys in both with no hash in common": sum(1 for k in shared_keys if not a_by_key[k] & b_by_key[k]),
    }


def main() -> None:
    a = json.load(open(sys.argv[1], encoding="utf-8"))
    report = {"A": a["probed_at"], "within A": within(a)}
    if len(sys.argv) > 2:
        b = json.load(open(sys.argv[2], encoding="utf-8"))
        report["B"] = b["probed_at"]
        report["A vs B"] = between(a, b)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
