# Data Source Feasibility Research — Danish Grocery Circulars

**Date:** 2026-11-29  
**Goal:** Verify whether structured weekly promotional offer data (**Circulars** and **Offers**, including unit prices and upcoming week availability) can be reliably collected for **REMA 1000, Netto, Lidl, MENY, and 365discount** before writing application code.

---

## Verdict: **GO (with adapter isolation)**

All five target **Chains** are live, structured, and retrievable without authentication via **Tjek / eTilbudsavis v2** (`https://api.etilbudsavis.dk/v2`), yielding **885 weekly offers** across all five chains in ~15 lightweight HTTP GET requests.

Two important caveats require deliberate design choices:
1. **Terms / lock-in risk:** Tjek A/S states their API is intended for commercial customer agreements (`https://tjek.com/terms`), even though v2 endpoints currently serve open JSON without auth. Wrapping Tjek behind a `CircularDataSource` adapter interface protects the app if direct chain adapters are needed later.
2. **Data normalization quirks:** `category_ids` is empty (`[]`) on 100% of offers, non-weekly multi-month catalogs (e.g. Lidl *"Fast lav pris"*) must be filtered out, and multipacks (`"24 x 33 cl"`, `"12 x 100 g"`) sometimes under-report `pieces` in Tjek's `quantity` object — solvable deterministically by cross-checking `description` text.

---

## 1. Primary Source: Tjek / eTilbudsavis API v2

**Endpoints verified live (2026-11-29):**
- `GET https://api.etilbudsavis.dk/v2/dealers/search?query=<name>&r_lat=55.6761&r_lng=12.5683&r_radius=50000&r_locale=da_DK`
- `GET https://api.etilbudsavis.dk/v2/catalogs?dealer_ids=<id>&...`
- `GET https://api.etilbudsavis.dk/v2/offers?catalog_ids=<id>&limit=100&offset=<n>&...`

### Coverage across the five target chains

| Chain | Tjek `dealer_id` | Weekly Circular (2026-11-29) | Offers Fetched | `quantity` Present | Images Present | `category_ids` Present | Mid-Week Future Start (`run_from > now`) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| **REMA 1000** | `11deC` | `Uge 49` (`RgqFXMK4`) | 131 | 131 (100%) | 131 (100%) | 0 (0%) | 8 |
| **Netto** | `9ba51` | `Netto uge 49` (`C9AnLlYi`) | 207 | 207 (100%) | 207 (100%) | 0 (0%) | 1 |
| **Lidl** | `71c90` | `Lidl avis (uge 49)` (`rychyFmb`) | 226 | 226 (100%) | 226 (100%) | 0 (0%) | 60 |
| **MENY** | `267e1m` | `MENY uge 49` (`B8aP-pug`) | 174 | 174 (100%) | 174 (100%) | 0 (0%) | 0 |
| **365discount** | `DWZE1w` | `Uge 48` (`ZDfrJNRO`) | 147 | 147 (100%) | 147 (100%) | 0 (0%) | 0 |
| **Total** | | | **885** | **885 (100%)** | **885 (100%)** | **0 (0%)** | **69** |

*Note:* Pagination works cleanly with `limit=100&offset=0,100,200,...`. All five weekly circulars have `all_stores: true`.

### Offer schema highlights
Every offer returned from `/v2/offers` includes:
- `id`, `ern`, `catalog_id`, `dealer_id`
- `heading` (e.g. `"HENRIETTELUND Skrabeæg"`, `"LURPAK"`)
- `description` (multi-line Danish text, often containing printed unit price and purchase limits)
- `pricing`: `{ price, pre_price, currency }` (`pre_price` is usually `null`, populated on only 8/885 offers)
- `quantity`: `{ unit: { symbol, si: { symbol, factor } }, size: { from, to }, pieces: { from, to, min, max } }`
- `run_from`, `run_till`, `publish` (ISO-8601 timestamps with timezone)
- `images`: `{ thumb, view, zoom }` (signed `image-transformer-api.tjek.com` URLs)

### Upcoming ("Næste uge") availability
Confirmed via live `/v2/catalogs` probe:
- **Upcoming Circulars:** Tjek returns future circulars (`run_from > now`) as soon as `publish <= now`. On 2026-11-29 (Sunday, first day of week 49 for most chains), 6 upcoming Danish catalogs were already live (e.g., `LET-KØB uge 49-50` starting `2026-11-29T23:00:00Z`, `JYSK`, `Din Isenkræmmer`, and Coop opening flyers). Weekly grocery chains typically publish next week's circular 2–4 days before start.
- **Upcoming Mid-Week Offers:** Within active circulars, individual offers can carry a later `run_from` (69 offers found across REMA 1000, Lidl, and Netto, e.g., REMA's *Kærgården 200g at 10 kr.* starting Dec 3 and Lidl's *HENRIETTELUND Skrabeæg 8 stk. at 10 kr.* starting Dec 3). Treating any offer with `run_from > now` as upcoming covers both next week's circulars and mid-week drops seamlessly.

### Observed data quality quirks (must handle in ingestion)

1. **Non-weekly / permanent catalogs must be filtered out:**
   - Lidl publishes `"Fast lav pris i Lidl"` (263 items, valid 3 months) and `"Julekatalog"` (54 items, valid 2.5 months).
   - REMA 1000, MENY, and 365discount publish inspiration magazines or promo flyers with `offer_count: 0`.
   - Netto separates groceries (`"Netto uge 49"`) and non-food (`"Netto uge 49 Nonfood"`).
   - **Ingestion rule:** Include catalogs with `offer_count > 0` and duration `(run_till - run_from) <= 16 days` (optionally excluding or tagging `"Nonfood"` catalogs).

2. **Multipack `pieces` under-reporting in `quantity`:**
   - Verified in live payloads across all 5 chains:
     - 365discount: *"Faxe Kondi eller Pepsi Max"* (`65 kr.`, desc `"24 x 33 cl. Literpris 8,21"`) → Tjek reports `size: 33 cl, pieces: 1` (would falsely yield `197 kr/l` if trusted blindly).
     - Lidl: *"ACTIMEL Drikkeyoghurt"* (`29 kr.`, desc `"12 x 100 g. Pr. kg 24,17"`) → Tjek reports `size: 100 g, pieces: 1`.
     - REMA 1000: *"Zendium Tandpasta"* (`29 kr.`, desc `"2x50 ml ... 290.00 pr. liter"`) → Tjek reports `size: 50 ml, pieces: 1`.
   - **Ingestion rule:** Parse explicit Danish unit-price annotations in `description` (present on **595 / 885 = 67%** of offers, e.g. `Pr. kg 24,17`, `Literpris 8,21`, `Stk. pris 2,50`) and `"N x M <unit>"` multipack expressions first; cross-check and fall back to Tjek's structured `quantity` (`price / (pieces.from * size.from..to * si.factor)`).

3. **Size ranges (~22% of offers):**
   - 193 / 885 offers span multiple pack sizes (e.g. *Kohberg Velsmag* `380–600 g` for `10 kr.`). Store both min and max normalized **Unit Price** (or use the worst-case/max unit price as conservative default while displaying the range).

4. **Empty `category_ids`:**
   - 0 / 885 offers carry `category_ids`. NemTilbud's own canonical **Category** taxonomy + deterministic classifier + **Alias Rules** (see [ADR-0001](../adr/0001-deterministic-matching-with-alias-rules.md)) are mandatory.

---

## 2. Fallback Source Reference: REMA 1000 Direct API

**Endpoints verified live (2026-11-29):**
- `GET https://api.digital.rema1000.dk/api/v3/departments` → **HTTP 200** (no auth): returns 15 structured Danish grocery departments (`Brød & Bavinchi`, `Frugt & grønt`, `Kød, fisk & fjerkræ`, `Køl`, `Frost`, `Mejeri`, `Ost m.v.`, `Kolonial`, `Drikkevarer`, `Husholdning`, `Baby og småbørn`, `Personlig pleje`, `Slik`, `Kiosk`, `Nemt & hurtigt`).
- `GET https://api.digital.rema1000.dk/api/v3/products?limit=3` → **HTTP 200** (no auth): returns structured products with name, size/brand (`underline`), labels, images, and `prices[]`.
- `GET /api/v3/offers` and `/api/v3/newspapers` → HTTP 405 (not exposed as GET collections on v3).

**Takeaway:** Direct chain APIs exist as viable fallbacks (especially REMA 1000), and REMA 1000's 15 department names also serve as a clean real-world inspiration for NemTilbud's canonical **Category** list.

---

## 3. Risks & Terms of Service

- **Tjek Terms (`https://tjek.com/terms`):** The API response includes `link: <https://tjek.com/terms>; rel="terms-of-service"`, and Tjek A/S documentation states API access is intended for business customers with a commercial agreement.
- **Practical impact:** For a **single-user, personal local tool** making ~15 GET requests once per day (with polite `User-Agent`, caching, and no scraping bursts), technical availability is currently high, **but** there is no SLA and unauthenticated access could be restricted in the future.
- **Architectural mitigation:** Keep Tjek ingestion isolated behind a `CircularDataSource` interface (`fetchCirculars()`, `fetchOffers(circularId)`), storing raw offer snapshots in SQLite. If Tjek restricts access later, individual chain adapters (REMA 1000, Salling/Netto, Lidl, Coop/365discount, Meny) can be plugged in without changing the domain model, price history, UI, or optimizer.

---

## Sources

1. Live HTTP probes against `https://api.etilbudsavis.dk/v2/dealers/search`, `/v2/catalogs`, and `/v2/offers` (executed 2026-11-29).
2. Live HTTP probes against `https://api.digital.rema1000.dk/api/v3/departments` and `/api/v3/products` (executed 2026-11-29).
3. Tjek A/S API & Terms documentation (`https://tjek.com/terms`, `https://tjek.com/`).
