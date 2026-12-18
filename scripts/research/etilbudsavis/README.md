# eTilbudsavis app API probes (issue #100)

Stdlib Python 3 scripts behind `docs/research/etilbudsavis-app-variants.md`. They only read from Tjek and never touch the database.

Set the app's public API key first. It is the Android key listed in `re/analysis/api.md` of [sshine/etilbudsavis-rs](https://github.com/sshine/etilbudsavis-rs), and it is not committed here:

```sh
export ETILBUDSAVIS_APP_API_KEY=...
cd scripts/research/etilbudsavis
```

| Script | Question | Run |
| --- | --- | --- |
| `probe_counts.py` | Q1: why the app `offers` call returns fewer Offers than v2 | `python3 probe_counts.py counts.json` |
| `probe_variants.py` | Q2, Q3: variant coverage, alternatives, per-variant Unit Price; writes a snapshot | `python3 probe_variants.py snapshot.json` |
| `probe_hash_stability.py` | Q4: the image hash as a product key | `python3 probe_hash_stability.py snapshots/2026-12-18.json [later.json]` |
| `probe_rate.py` | Q5: batch size limit and back-to-back load | `python3 probe_rate.py snapshot.json 100` |

`snapshots/2026-12-18.json` holds the Offers with variants from the first probe (Offer id, Chain, Circular, title, and each variant's name, size and image hash). `offerProducts` is empty once an Offer expires, so the follow-up for Q4 must run `probe_variants.py` again while a later week is live, and compare it with this file.
