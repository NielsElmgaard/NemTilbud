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
| `probe_variants.py` | Q2, Q3: variant coverage, alternatives, per-variant Unit Price; writes `full.json` and the snapshot `full.variants.json` | `python3 probe_variants.py full.json` |
| `probe_expired.py` | Q4: whether `offerProducts` still answers after an Offer expires (reads the local database read-only) | `python3 probe_expired.py ../../../data/nemtilbud.db 40` |
| `probe_hash_stability.py` | Q4: the image hash as a product key | `python3 probe_hash_stability.py snapshots/2026-12-18.json [later.json]` |
| `probe_rate.py` | Q5: batch size limit and back-to-back load | `python3 probe_rate.py full.json 100` |

`snapshots/2026-12-18.json` is the `full.variants.json` of the 16:43 UTC run: the Offers with variants (Offer id, Chain, Circular, title, and each variant's name, size and image hash). `offerProducts` is empty once an Offer expires, so the follow-up for Q4 must run `probe_variants.py` again while a later week is live, and compare its `.variants.json` with this file.
