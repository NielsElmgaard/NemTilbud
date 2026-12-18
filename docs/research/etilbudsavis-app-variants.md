# Per-variant Offer data from the eTilbudsavis app API

**Issue:** #100
**Probed:** 2026-12-18, 16:20–16:45 UTC (all numbers below), unless a line says otherwise
**Scripts:** `scripts/research/etilbudsavis/` (stdlib Python; the API key comes from `ETILBUDSAVIS_APP_API_KEY`)
**Draft decision:** [ADR-0012](../adr/0012-app-api-enriches-tjek-v2-offers-with-variants.md) (`proposed`)

## Summary

- The app API (`etilbudsavis.tjek.com`) gives variants for REMA 1000, Netto and Meny, and for 365discount's other edition of this week's Circular. It gives **none for Lidl**. Over all 1,646 v2 Offers, 396 (24 %) have at least one variant.
- A variant is a **catalogue product the Offer covers**, not an alternative from the title. For only 39 % of Alternative Offers does the number of variants equal the number of alternatives; for 56 % there are more variants than alternatives (flavours, pack types).
- Variant sizes are consistent with the v2 size range (96.5 % fall inside it), but 12 % of variants have no size, and `price / unitSize` reproduces the app's own maximum Unit Price for 86 % of Offers. A per-variant Unit Price is usable only behind checks.
- **Variants disappear when the Offer expires.** `offerProducts` returns `[]` for every expired Offer tried. It must be read during the sync, while the Offer is live.
- The Offer count gap is explained: the app's `offers` call merges an Offer that appears in two Circulars, and 365discount runs two editions of "Uge 51 - A", of which v2 lists one and the app the other.
- No rate limiting was seen: 300+ requests, all HTTP 200, no rate-limit headers. A read takes at most **50 keys**.
- **Recommendation: (b)**, v2 stays primary and the app API only enriches Offers with variants. Niels decides; see the last section.

## How the source works

Read requests are `POST https://etilbudsavis.tjek.com/` with `{"data": [base64(JSON [dataKey, params]), ...]}`; the answer is NDJSON, one line per key. Headers: `x-api-key` (the Android app's public key), `x-location`, `content-type`. No account or token is needed. See `re/analysis/api.md` in [sshine/etilbudsavis-rs](https://github.com/sshine/etilbudsavis-rs). Offer ids (`publicId`) and business ids are the v2 ids.

A request with more than 50 keys fails with HTTP 400, `Invalid data request: at most 50 keys per request`.

## Q1: the Offer count gap

`probe_counts.py`. v2 is every Offer of every Circular the Tjek adapter would read (dealer id, 50 km around Copenhagen). "App base" is the `offers` key with `businessIds` and `hideUpcoming: false`.

| Chain | v2 | App base | Other geohash / `maxRadius` / no `hideUpcoming` | `publicationIds`, one call per v2 Circular | v2 ids not found by any call |
| --- | ---: | ---: | ---: | ---: | ---: |
| REMA 1000 | 137 | 137 | 137 | 137 | 0 |
| Netto | 338 | 293 | 293 | 338 | 0 |
| Lidl | 871 | 654 | 654 | 871 | 0 |
| Meny | 161 | 161 | 161 | 161 | 0 |
| 365discount | 139 | 124 | 124 | 8 | 131 |

Geohashes for Aarhus (`u1zr2`) and Odense (`u1z7h`), `maxRadius` 50 km with coordinates, and leaving out `hideUpcoming` changed nothing.

**Netto and Lidl: the app merges an Offer that appears in two Circulars.** Asked per publication, the app returns every v2 Offer. Asked per business, it drops Offers whose name and price already appear in another Circular:

- Lidl "Lidl avis (uge 51)" (`p7V4iK2h`): 7 of 207 in the base call. Of the 200 missing, 196 have the same name and price as an Offer in the base result, mostly from "Weekendavis (uge 51)", which repeats the same items. "Nyd smagen af jul" (10 of 20) and "Fast lav pris" (246 of 253) lose Offers the same way.
- Netto "AU51 Nonfood" (`WxSZc8Pa`): 18 of 45. Of the 27 missing, 26 repeat a name and price from "AU51". "AU51" itself: 162 of 180.

This is the same kind of merge as ADR-0008 does at ingestion, but done by Tjek, without telling which Circular the kept Offer came from.

**365discount: two editions of one Circular.** There are two publications labelled "Uge 51 - A", same dates, same stores: `9GQ2H0DN` (131 Offers) and `caCv7uIQ` (124 Offers). v2's `catalogs` call lists only `9GQ2H0DN`; the app lists only `caCv7uIQ`. The app's `offers` call returns nothing for `9GQ2H0DN`, but its `offer` key still returns each of those 131 Offers by id. Only 63 Offers of the two editions have the same name and price. Which one is current, and why the two calls disagree, is unexplained.

**Meny and REMA 1000** match exactly today. The 416 v2 versus 391 app Offers for Meny on 2026-12-16 fell on two live Circulars; today there is one.

## Q2 and Q3: variant coverage

`probe_variants.py`, over every v2 Offer, the way a sync would read them. "Alternative" means the title contains "eller" (not "med eller uden"). "Size range" means v2 `quantity.size.from ≠ to`.

| Chain | Offers | ≥1 variant | ≥2 variants | Alternative Offers | … with ≥2 variants | Size range Offers | … with ≥2 distinct sizes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| REMA 1000 | 137 | 131 (96 %) | 70 (51 %) | 47 | 45 | 44 | 33 |
| Netto | 338 | 140 (41 %) | 81 (24 %) | 59 | 32 | 53 | 22 |
| Lidl | 871 | 0 | 0 | 106 | 0 | 74 | 0 |
| Meny | 161 | 125 (78 %) | 89 (55 %) | 62 | 52 | 38 | 33 |
| 365discount (v2 edition `9GQ2H0DN`) | 139 | 0 | 0 | 52 | 0 | 43 | 0 |
| **All** | **1,646** | **396 (24 %)** | **240 (15 %)** | **326** | **129 (40 %)** | **252** | **88 (35 %)** |

365discount's app edition `caCv7uIQ` has variants on all 124 Offers, 87 with ≥2. So through v2 ids, 365discount gets variants only when v2 lists the same edition as the app.

The local database is not a usable base for this: `offerProducts` is empty for every expired Offer tried (up to 40 each from REMA 1000 weeks 48 to 50, Netto weeks 48 and 49, the Meny week that ended the day before, and 365discount week 50), while the `offer` key still returns those Offers. Coverage was therefore measured on the live v2 Offers instead of the local 416 "eller" and 182 Unit Price range Offers.

Both "Flere varianter" Offers ("Kohberg brød", 4 variants) and Alternative Offers are covered, at the same Chains.

### Variants against alternatives

For the 135 Alternative Offers with variants, compared with the number of parts the title splits into on "," and "eller":

| | REMA 1000 | Netto | Meny | All |
| --- | ---: | ---: | ---: | ---: |
| variants = parts | 18 | 14 | 20 | 52 (39 %) |
| variants > parts | 27 | 18 | 30 | 75 (56 %) |
| variants < parts | 0 | 1 | 7 | 8 (6 %) |

Variants are the catalogue products behind the Offer. "Pålækker Pålæg, baconpostej eller salami-hapser" has 8 (Bamsepålæg, Hamburgerryg, Rullepølse, …); "Spangsberg eller Nørregade chokolade" has 8. They cannot be mapped 1:1 to alternatives; mapping would need the matching rules to assign each variant to an alternative.

**Duplicates.** 13 Offers have a variant twice with the same name and size (14 pairs, e.g. SØDMÆLK 3,5% 1 l, FAXE KONDI 33 cl). No pair shares an image hash: they are two catalogue products with the same name, such as a can and a bottle, or a single and a multipack. A reader must dedupe by name and size, or keep both.

**Variant names** are of mixed quality: upper-case short names ("KARRY SILD"), names with the size inside ("Fersk Andebryst 200-250g") and a broken encoding ("Frilandsgris fl�skesteg 1200-1500g").

### Per-variant Unit Price

| Check | REMA 1000 | Netto | Meny | All |
| --- | ---: | ---: | ---: | ---: |
| Variants | 372 | 372 | 693 | 1,437 |
| … with a size | 241 (65 %) | 364 (98 %) | 666 (96 %) | 1,271 (88 %) |
| … size inside the v2 size range (where comparable) | 220 / 233 | 271 / 282 | 434 / 444 | 925 / 959 (96.5 %) |
| Offers where max(`price / unitSize`) = the app's `unitPrice` (±0.5 %) | 84 / 98 | 120 / 133 | 95 / 116 | 299 / 347 (86 %) |
| Netto: computed max / min = the "Pr. kg" in the description | | 100 / 111, 79 / 111 | | |

What goes wrong in the other 14 %:

- **Variant sizes that are not what is sold.** "Fiskemandens Karry, krydder eller marinerede sild" is 290–530 g, but two variants say 600 g. "Humlum Tarteletter" has a variant "HUMLUM" of 22.5 g (one tartelet of ten).
- **Weighed goods priced per ½ kg** ("Rødkål, PR. ½ KG", "Rå rullepølse 1.2 kg"): the price is not for the variant's size.
- **Variants without a size** (REMA 1000: 131 of 372), so the range is computed from a subset.

A per-variant Unit Price is therefore usable only where the variant's size lies inside the Offer's size range and the Offer is not sold by weight; otherwise the Offer's Unit Price stays.

### Other structured fields

Every Offer from the `offer` key has `unitPrice`, `baseUnit` and `departmentSlug`. `appPrice` is set on 68 Lidl, 5 Netto and 9 Meny Offers; `membershipPrice` on 1 Meny Offer. These are useful to ADR-0009 but not needed for variants.

## Q4: the image hash as a product key

`probe_hash_stability.py` on the 2026-12-18 snapshot (1,437 variants; `snapshots/2026-12-18.json`):

- 1,223 variants have a `product-<hash>` image; 214 (15 %) have none.
- 1,166 distinct hashes. One hash carries 4 different names (Doritos, Fanta, Innocent, cava): a placeholder image, so a hash is not a key on its own. One hash has two sizes.
- **Across weeks within a Chain:** a hash appears in both live weeks' Circulars 31 times at REMA 1000 (Uge 51A and Uge 52) and 16 times at Netto (AU51 and AU52), each time with the same name and size.
- **Across Chains:** 6 hashes appear at both Meny and Netto with the same name ("Cocio classic", "Faxe Booster", …): it is Tjek's product catalogue, not a Chain's.
- 24 (name, size) pairs have two hashes (SØDMÆLK 3,5% 1 l, FAXE KONDI 33 cl, LURPAK SMØRBAR 200 g). A hash is finer than a NemTilbud **Product**.
- Two snapshots three minutes apart: all 1,166 hashes identical with identical names and sizes.

**Still to check, at least one week later** (re-run `probe_variants.py` while that week is live, then `probe_hash_stability.py snapshots/2026-12-18.json <new>.json`): for (name, size) pairs in both snapshots, the share that keeps the same hash, and whether any hash changes name or size. Because variants vanish at expiry, the follow-up must compare against this committed snapshot, not against the API.

## Q5: rate limits

| Run | Requests | Result | Time |
| --- | --- | --- | --- |
| One sync's worth (`probe_variants.py`), ×3 | 32 v2 + 88 app (3,292 keys) each | all HTTP 200 | 47–54 s each |
| Back-to-back (`probe_rate.py`) | 100 app requests × 40 keys | all HTTP 200 | 35 s; median 0.32 s, max 1.35 s |

In about 30 minutes the API answered more than 400 app requests without a 429 or a slowdown. Responses carry no rate-limit or retry headers (only `server: Google Frontend`). A sync with variants needs `ceil(1,646 / 50)` = 33 `offerProducts` requests, or 66 with the `offer` key for structured prices. That adds well under a minute to the GitHub Actions sync (ADR-0007), which is not under the Worker's 50 subrequests.

## Recommendation

Options:

- **(a)** The app API replaces v2, and v2 stays as a fallback adapter.
- **(b)** v2 stays the primary `CircularDataSource`; the app API only enriches Offers with variants and structured prices.
- **(c)** The app API alone is primary.

**Recommended: (b).** Reasons:

1. **Variants are extra data, not the backbone.** They cover 24 % of Offers, none at Lidl, and do not map 1:1 to alternatives. A sync must work without them, which (b) gives for free: if the key is revoked or the format changes, enrichment fails and the sync stores what it stores today.
2. **The app's Offer list is worse for ingestion.** Per Chain it merges Offers across Circulars, so it cannot fill `offers.circular_id` without one call per publication. That makes (a) and (c) rebuild what v2's `catalogs` already gives.
3. **A v2 fallback under (a) is expensive.** Two full adapters must map to the same `ExternalCircular` and `ExternalOffer`, with tests and fixtures for both, plus switching logic, and the 365discount edition split means the two can disagree on which Offers exist. A fallback that rarely runs will rot.
4. **(c) puts all ingestion on a key Tjek can revoke**, under terms (§8) that do not allow it.
5. **Ids are shared**, so enrichment needs no remapping: `offerProducts {publicId: <v2 offer id>}`.

Costs and risks of (b):

- **365discount** gets variants only when v2 and the app list the same edition. Today they differ, so 365discount gets none.
- Enrichment must run during the sync, because variants vanish at expiry. Missed variants cannot be backfilled.
- 33 to 66 extra requests per sync, with an undocumented key in a GitHub secret.

What (b) needs, without changing `CircularDataSource`: a second, optional port (for example `OfferVariantSource.fetchVariants(offerIds)` → variants per Offer id), called by the sync service after `fetchOffers`, whose failure is logged and does not fail the Chain. On the data side, per-variant pack size and Unit Price would live on the `offer_products` link (ADR-0010) once each variant is matched to a **Product**; the variant's own name would be matched as an alternative's text is today, and a variant whose size lies outside the Offer's size range, or that has no size, keeps the Offer's Unit Price.

The decision is Niels's. The draft is ADR-0012 (`proposed`).
