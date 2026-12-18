# The Chains' own APIs as an Offer source

**Issue:** #143
**Probed:** 2026-12-18, 17:14–17:45 UTC; the time of each run is given with its numbers. Public search on the same day.
**Scripts:** `scripts/research/chains/` (stdlib Python and one `tsx` helper; no keys, tokens or cookies)
**Builds on:** [data-sources.md](data-sources.md), section 2 (REMA 1000 direct API, 2026-11-29), which this does not repeat, and the eTilbudsavis app API research of #100 (`etilbudsavis-app-variants.md`, PR #142).

Each answer is marked **found**, **not found by public search** or **unknown**. No company was contacted, and nothing was signed up for.

## Summary

| Chain | Official Offer API (Q1) | Best keyless route of the Chain's own | What it gives (Q2, Q3) | Recommendation (Q6) |
| --- | --- | --- | --- | --- |
| REMA 1000 | not found by public search | web shop API `api.digital.rema1000.dk/api/v3` | Whole assortment in 4 requests. Every promotional price has dates, `compare_unit_price` and a pack size. Matches 63 of 65 and 38 of 39 Offers of this week's Circulars, but **not next week's** until it starts. | **Enrich** |
| Netto | found, but not for the Circular: Salling Group's API needs a token, and its portal is offline | none: netto.dk shows Tjek's Circular | — | **Keep Tjek** |
| Lidl | not found by public search | Schwarz leaflet API `endpoints.leaflets.schwarz/v4` | This week's food Circular only: title, brand and price per product. No size, no Unit Price. 90 of 207 Offers. | **Keep Tjek** |
| Meny | not found by public search | iPaper flipbook behind ugensavis.meny.dk | 792 items for 157 of 161 Offers, each with EAN, pack size and (768) printed Unit Price, mostly named after their Offer | **Enrich** |
| 365discount | found, closed: Coop's API Management lists offer APIs, behind a subscription key that needs approval | none: the 365avis is Tjek's | — | **Keep Tjek** |

- No Chain has a public, documented API for its weekly Circular. The two official catalogues that list offer-like APIs (Salling Group, Coop) both require a key that this issue does not request.
- Every Chain's own website shows its Circular through a third party. Netto, REMA 1000 and 365discount use Tjek, Meny uses iPaper, and Lidl uses its parent group's leaflet service. A Chain adapter would therefore not remove a third party for Netto or 365discount.
- Two Chain sources answer #100's variant question better than the app API: **REMA 1000** (per-product size and Unit Price on all promotional prices) and **Meny** (per-item EAN and pack size on all 792 items). Neither can replace v2: neither lists next week's Offers ahead of time, and REMA has no Circular at all.
- **For #100 / ADR-0012:** if REMA 1000 and Meny are enriched from their own data, the app API's variants add only Netto (140 of 338 Offers on 2026-12-18, per #100). See the last section.

## Q1: official APIs

**REMA 1000: not found by public search.** No developer portal answers for REMA 1000 Denmark: `developer.rema1000.dk` and `api.rema1000.dk` have no address (`probe_routes.py`). REMA 1000 Norway ran an API portal, `apiportal.rema.no`. It does not resolve today, its archived terms (Wayback, [2025-04-05](https://web.archive.org/web/20250405012757id_/https://apiportal.rema.no/termsofuse)) name only "REMA 1000 i Norge AS", and its archived public API list was empty ([2025-03-30](https://web.archive.org/web/20250330034215id_/https://apiportal.rema.no/developer/apis?$top=50&$skip=0&skipWorkspaces=true&api-version=2022-04-01-preview)). Those Norwegian terms say the API is "available solely for the purpose of advertising REMA 1000's stores and products" and "may NOT be used by any competitors of REMA 1000 for the purposes of analysing … REMA 1000 pricing". Unknown: whether REMA 1000 Denmark has a partner API that is not public.

**Netto (Salling Group): found, but it does not cover the Circular.** The Salling Group developer portal (`developer.sallinggroup.com`) does not resolve today (`probe_routes.py`); its archived API reference ([Wayback, 2025-06-14](https://web.archive.org/web/20250614144921id_/https://developer.sallinggroup.com/api-reference)) lists Anti Food Waste, Product Suggestions (Bilka ToGo products only), Stores, Holidays and Jobs. None is the weekly Circular. Access is a bearer token from a project on the portal; quotas were "Anti food waste 10,000 requests per day; Product suggestions 10,000 requests per month". The terms ([v1.0, Wayback 2022-03-21](https://web.archive.org/web/20220321092436id_/https://documents.sallinggroup.com/consent/salling_group_developer_program_terms_of_use_and_license_v1_0.pdf)) allow use "only … for the purpose of making the Data available on the Developer's Application", forbid changing the data without written consent (§3.3), and make it free of charge with a right to charge on 14 days' notice (§4). netto.dk's own JavaScript (`netto.dk/_next/static/chunks/360-1c549ca2429d0af7.js`, read 2026-12-18) configures `sallingGroupApiUrl: "https://api.sallinggroup.com"` and `leafletOffers: "/v1/leaflet-offers"`. That endpoint is not in the catalogue, and without a token it answers HTTP 401 (`probe_routes.py`). Unknown: whether the portal is gone for good, and whether `leaflet-offers` would be granted to a third party.

**Lidl: not found by public search.** `developer.lidl.dk` does not resolve. The Lidl Plus clients on GitHub that the issue's quick look found cover receipts and coupons in Germany and Austria, not Danish Circulars (not re-checked). Unknown: whether Lidl or the Schwarz group offers partner access to its leaflet service.

**Meny (Dagrofa): not found by public search.** `developer.dagrofa.dk` and `api.dagrofa.dk` do not resolve. Dagrofa publishes apps (MENY Danmark, Dagrofa Engros) but no developer programme was found. Unknown: whether a partner API exists.

**365discount (Coop Danmark): found, closed.** Coop runs an Azure API Management portal (`coopapi.developer.azure-api.net`; its landing page is the generated default, and `developer.coop.dk` points to it). Its anonymous catalogue lists 9 APIs (Assortment, Core, Marketing v1.1, Offer API V2, Partner, Product, two Recipe APIs, Store), including Marketing (with `GET /marketing/paperoffers` and `/marketing/etilbudsavispublications`) and Offer API V2 (`/api/Offers/paperOffers`, `/api/Offers/memberOffers`). The catalogue has two products: "Basic" (approval required, "not intended to be used by developer, but only software clients") and "Basic Trial" (no approval required, "10 calls/minute up to a maximum of 200 calls/week"). Neither has terms. The probe lists the 9 APIs and the operations above. `paperoffers` answers 401 "missing subscription key" (`probe_routes.py`). Unknown: which APIs the trial includes, the price, the terms, and whether `paperoffers` covers 365discount's Circular.

## Q2: the unofficial routes

### REMA 1000: the web shop API (found)

`probe_rema_week.py`; REMA read at 17:17 UTC and v2 at 17:16 UTC. `GET /api/v3/products?per_page=1000&page=1..4` returns all 3,839 products (`per_page` stops at 1,000). Each product has one price row (3,707) or two (132). A row has `price`, `is_advertised`, `is_campaign`, `starting_at`, `ending_at`, `max_quantity`, `price_over_max_quantity`, `deposit`, `compare_unit` and `compare_unit_price`. There is no Circular: `/api/v3/offers`, `/campaigns` and `/newspapers` answer 405.

**What the flags mean.** Over all rows: neither flag 3,635, both 225, `is_advertised` only 83, `is_campaign` only 28. Every product with an advertised row (308) carries the label "Avisvare" (id 9001). In the probe week (13–23 December, 336 promotional rows):

| Flags | Rows | Batch items (`is_batch_item`) | Run longer than 60 days | Rows no v2 Offer matched | Meaning |
| --- | ---: | ---: | ---: | ---: | --- |
| advertised and campaign | 225 | 48 | 0 | 10 | A Circular Offer with the Circular's dates |
| advertised only | 83 | 79 | 78 | 7 | A Circular Offer on a batch item ("Partivare"), priced until sold out: its row ends in January–March 2027 or 2099 |
| campaign only | 28 | 0 | 7 | 27 | An in-store campaign that is not in the Circular, e.g. Coca-Cola 33 cl at 3.50 since 25 October, beer at 12.50 |

So `is_advertised` means "in the Circular" and `is_campaign` means "time-limited". A source that wants only Circular Offers (ADR-0004) keeps rows with `is_advertised`; `is_campaign` alone would add in-store campaigns that are not in any Circular.

**One week against v2.** Each v2 Offer was matched to REMA's promotional rows with the same price, overlapping dates and a shared word. Weighed goods and multi-buys were matched on Unit Price instead, because REMA prices a weighed product at a nominal weight ("FLÆSKESTEG 1.45 KG" at 20.16 is 13.90/kg) while v2 gives a price per ½ kg (6.95). A REMA row claimed by several Offers stays with the one sharing the most words.

| v2 Circular | Offers | Matched | … on Unit Price | v2 only | REMA products matched |
| --- | ---: | ---: | ---: | ---: | ---: |
| Uge 51A (13–19 Dec) | 65 | 63 | 2 | 2 | 213 |
| Uge 51B (17–23 Dec) | 39 | 38 | 5 | 1 | 88 |
| Uge 52 (20–23 Dec, starts in two days) | 29 | 14 | 2 | 15 | 51 |

- **v2 only, this week (3):** "Premier Is" (a probe miss: REMA names the ices "SKILDPADDE IS", "ASTRONAUT IS" with brand "TOMS"), "Diciotto Primitivo Puglia" at 99 (REMA shows 99 as an unflagged ordinary price from 13 December), and "Røde tulipaner" (not in REMA's assortment).
- **REMA only (44 of 336 rows):** 27 of the 28 campaign-only rows (not in the Circular, as above), and 17 advertised rows. By hand, 9 of the 17 belong to a v2 Offer the probe missed: three fonds ("Fond eller REMA 1000 sauce"), three Toms ices ("Premier Is"), "HK. GRIS & KALV 4-7%" (an abbreviation), Maoam under "Haribo slikpose" and Dumle under "Fazer slikpose". For the other 8 (Nordic Pilsner 6-pack, "HK. GRIS & KALV 8-12%", ribbenssteg, mørbrad, Tulip baconleverpostej, three Villa Borghetti wines) no v2 Offer was found.
- **Next week is not there.** 13 of Uge 52's 14 matches are rows that started before Uge 52 (campaigns running to 26 December that Uge 52 repeats). Of the 132 rows that start after the probe day, 131 are the ordinary price that follows a campaign and 1 is a campaign. A Circular's new prices appear only on its first day. For example, "HEL KYLLING 1350 GR." has one row, 54.95 until 19 December, while v2's Uge 52 sells it at 39 from 20 December.
- **Purchase limits agree.** Of the 198 matched rows with a `max_quantity`, 180 have the same limit in the v2 text ("Ved køb af flere end 6 stk. …").

### Lidl: the Schwarz leaflet API (found)

`probe_lidl_flyers.py`; flyers read at 17:33 UTC, v2 at 17:32 UTC. lidl.dk's tilbudsavis page links 8 flyers, and `GET https://endpoints.leaflets.schwarz/v4/flyer?flyer_identifier=<slug>&region_id=0&region_code=0` returns each one with its Circular dates (`startDate`, `endDate`, `offerStartDate`, `offerEndDate`), a PDF and `products`.

| Flyer | Offer dates | Products |
| --- | --- | ---: |
| `d-13-19-dec` "Lidl avisen" | 13–19 Dec | 109 |
| `d-13-19-old` "Lidl avisen" (a second edition) | 13–19 Dec | 101 |
| `d-20-23-dec` "Lidl avisen" (next week) | 20–23 Dec | 0 |
| `nonfood-kw51`, `nonfood-kw52`, "Fast lav pris", "Julekatalog", "En magisk jul" | | 0 each |

A product has `productId`, `title`, `price` (a string), `brand` (142 of 210), `description` (79 of 210, e.g. a purchase limit), a category and a link to its lidl.dk product page. It has no size, no Unit Price and no dates of its own (v2 has 59 of this week's Offers starting mid-week, on 16 December). Of the 109 products, 108 match a v2 Offer on price and a word. But they cover only 90 of the 207 Offers of v2's "Lidl avis (uge 51)". The v2 Offers that are missing are mostly non-food (flowers, Silvercrest, Parkside, Vileda), plus some food (Odense Nougat, Fin Carré). Next week's flyer is listed with no products. Unknown: when its products appear.

### Meny: the iPaper flipbook (found)

`probe_meny_ipaper.py`; read at 17:41 UTC, v2 at 17:32 UTC. `ugensavis.meny.dk` ("MENY uge 52") is an iPaper flipbook. Its page embeds three signed URLs to "enrichment" chunks (`cdn.ipaper.io/…/Enrichments/v1/…/Page1-11.json`); the signatures expire after about 24 hours (2026-12-19 17:00 UTC). An enrichment is a hotspot on a page: 792 are shop items (type 13) and 110 are links with only a title (type 6).

A shop item has `productId` (an EAN-13 for 781 of 792), `name`, `price` and `desc` with the pack size and printed Unit Price: "Kk Piskefløde 36%. 500 ml (Literpris 13,90)" at 6.95. 741 names end with the Offer's title in parentheses: "Kims Meny Chips (Kims Meny Chips eller Franske Kartofler)".

- 643 items link to a v2 Offer by that title and the price, and 148 more by price and a shared word; 1 ("Weekendmenu") links to none.
- 157 of v2's 161 Offers get items. The 4 without are "MERE TID I WEEKENDEN", "ROYAL GREENLAND DISKO BAY STORE REJER", "Børnemenu" and "NYTÅRSMENU".
- Items per Offer: 1 for 48 Offers, 2–5 for 72, and up to 57 for one Offer.

Unknown: whether next week's flipbook is published before it starts. ugensavis.meny.dk showed only the current one.

### Netto and 365discount (no route of their own)

netto.dk's tilbudsavis renders Tjek Circulars on the server (dealer `9ba51`, `squid-api.tjek.com`), and 365discount.coop.dk's 365avis loads Tjek's SDK with publication `caCv7uIQ`, the edition #100 found only the app API lists. Their own offer APIs (`api.sallinggroup.com/v1/leaflet-offers`, Coop's `paperoffers`) answer 401 without a key. Netto's product search runs on Algolia (index `prod_NETTO_PRODUCTS`, seen in the public repo `bgarcevic/everydai`); it needs a search key from the website and was not probed, so whether it marks Circular Offers is **unknown**. Third-party scrapers say the same: one Coop scraper on Apify "uses the Tjek … public offers API rather than scraping web pages".

## Q3: pack size and Unit Price at the source

| | REMA 1000 (`probe_rema_week.py`) | Meny (`probe_meny_ipaper.py`) | Lidl |
| --- | --- | --- | --- |
| Pack size per product | all 336 promotional rows (`underline` starts with it: "285 GR. / EASIS") | all 792 items (in `desc`: ". 500 ml") | none |
| Unit Price per product | all 336 (`compare_unit_price`; kg 254, l 79, stk 3) | printed in `desc` on 768 of 792 | none |
| Agrees with NemTilbud's Unit Price (within its range, ±1 %) | 310 of 314 price-matched rows; 104 of 106 Offers | 736 of 767 items with a comparable unit | — |
| Alternative Offers with ≥2 products / ≥2 distinct sizes or Unit Prices | 44 / 27 of 47 | 62 / 41 of 62 | — |

So both REMA 1000 and Meny answer #100's variant question at the source, for every Offer they match, which the app API did not (REMA 1000 variants there lacked a size 35 % of the time).

The disagreements, checked by hand:

- **REMA 1000 (4 rows).** One is a probe mismatch: "DRONNING MANDLER / LAKRIDS" was matched to a liquorice Offer. Three are "REMA 1000 Rogn eller kippers": REMA's 92.31/kg is per drained weight (130 g), the same as the "Max. 92.31 pr. kg" printed in v2, while NemTilbud's 60.00–63.16 uses the 190–200 g gross weight.
- **Meny (20 items).** 16 are two beer and soda Offers ("TUBORG ELLER CARLSBERG" at 85, "TUBORG CLASSIC, COCA-COLA ELLER MONSTER" at 79). Every item there prints the same "Max. literpris" (28.33, 19.95), the Offer's maximum and not the item's own, while NemTilbud has one value (14.31, 13.17). Three are "GRØN BALANCE ØKOLOGISKE SURVARER", printed max 62.07/kg against NemTilbud's max 51.43. One is "STORE APPELSINER", "Stk. pris v/5 stk. 3,99" against NemTilbud's 0.80/stk.

A Meny item's printed Unit Price can be the Offer's maximum, not its own, so a per-item Unit Price should be computed from the price and the item's pack size. Three of these disagreements look like NemTilbud errors, not source errors: kippers (drained weight), the survarer max and the oranges. They are outside this issue.

## Q4: shape: products against Circulars and Offers

A Circular lists promotions; REMA's API and Meny's flipbook list products. In the glossary's terms:

- **Circular.** REMA 1000 has none: no list endpoint, and its advertised rows' date windows do not line up with v2's Circulars (Uge 51B is 17–23 December in v2 and 17–26 December in REMA). Lidl's flyer is a Circular, with dates. Meny's flipbook is one Circular ("MENY uge 52"), but its enrichments carry no dates.
- **Offer.** Several REMA products at one price in one window may be one Offer ("Coca-Cola, Fanta, Tuborg Squash eller Schweppes": 8 products) or several Offers that happen to share a price (many items at 12 kr.). REMA does not say which. So an Offer cannot be rebuilt from REMA alone without guessing, and the guess fails exactly where ADR-0008 and ADR-0010 need it. Meny names the Offer in each item (741 of 792), so its grouping is given. Lidl lists one product per row, with no grouping and no size.
- **ADR-0008 (deduplication).** A product-level source repeats a product across overlapping Circulars: REMA's campaign rows to 26 December match Offers in both Uge 51B and Uge 52. If the Chain's data only enriches a v2 Offer, keyed by that Offer, deduplication stays as it is.
- **ADR-0010 (one Product per alternative).** Product rows are what ADR-0012 calls variants: each alternative's Product gets the REMA products or Meny items assigned to it by the matching rules, and with them its own pack sizes and Unit Price on the `offer_products` link. REMA and Meny give a size for every one of them.
- **`CircularDataSource`.** REMA 1000 cannot fill `fetchCirculars` (no Circulars) or `fetchOffers` (no grouping, no next week). Lidl can fill `fetchCirculars`, but `fetchOffers` only for this week's food Circular, without `rawQuantity` or per-Offer dates. Meny could fill `fetchOffers` for the current Circular from items grouped by title, but without dates, descriptions or next week. Netto and 365discount have nothing to fill it with. None of the five can replace the Tjek adapter without changing the port or losing upcoming Circulars (Next-Week Warning). As an enrichment, REMA 1000 and Meny fit the optional port that #100 proposed (variants per Offer id), with no change to `CircularDataSource`.

## Q5: trust

`probe_routes.py` (see its output for each request) and public search, 2026-12-18.

| Route | Version in URL | Seen since (earliest Wayback capture) | Terms found | robots.txt of the API host | Without a key | Chain's own data |
| --- | --- | --- | --- | --- | --- | --- |
| REMA 1000 `api.digital.rema1000.dk/api/v3` | v3 (v1 on the same host; no v2) | host and v3: 2025-02-06. The older `cphapp.rema1000.dk/api` (rema1000.dk itself) since 2018-04-13: v1 2018, v2 2022-04-03, v3 2023-01-29 | none for Denmark | `Disallow:` with no path: allows all. (rema1000.dk disallows `/api/*` on its own host.) | 200, no rate-limit headers | yes: REMA's web shop |
| Lidl `endpoints.leaflets.schwarz/v4/flyer` | v4 (v3 seen 2022-09-29) | host 2022-08-11; v4 2023-01-29 | none on lidl.dk's legal page | none (404) | 200, no rate-limit headers | yes: the Schwarz group's leaflet service |
| Meny `ugensavis.meny.dk` and `cdn.ipaper.io/…/Enrichments/v1/` | v1 in the enrichment path | ugensavis.meny.dk since 2022-08-08 | none found | ugensavis.meny.dk disallows `/*.js` and `/*.xml`, not the page; the chunks are on iPaper's CDN | 200; chunk URLs signed, expire after ~24 h | Meny's data (EANs, printed Unit Prices) in iPaper's format |
| Netto `api.sallinggroup.com/v1/leaflet-offers` | v1 | never captured | Salling Group developer terms v1.0 (2022) | `Disallow: /`, except e-commerce search and CMS pages | 401, "requires authentication" | yes |
| 365discount `api.cl.coop.dk/marketingapi/v1.1/marketing/paperoffers` | v1.1 | host: one capture, 2017-06-07; developer portal 2024-10-03 | the portal's products have empty terms | none (404) | 401, "missing subscription key"; "Basic Trial": 10 calls a minute, 200 a week | yes |
| For comparison: Tjek `squid-api.tjek.com/v2` | v2 | 2020-12-07 (v4 2021-05-11) | tjek.com/terms §8, sent as a `link` header | none (404) | 200 | no: an aggregator's copy, as #100 found |

None of the routes sent rate-limit headers or a 429 in this study (all probes together: about 70 requests, at most one a second).

**Is it the Chain's own data?** REMA 1000's API serves REMA's web shop. Its prices are REMA's own: the purchase limits match the Circular's text in 180 of 198 rows, and its `compare_unit_price` equals the Unit Price printed in v2 even where NemTilbud's differs (kippers). Meny's items carry Meny's EANs and printed Unit Prices, written by Meny into a vendor's (iPaper's) format. Lidl's flyer data comes from its parent group's leaflet service. In all three cases this is the Chain's own data, not a copy by an aggregator. Unknown: whether the web shop prices equal the till prices in every store; REMA's `is_available_in_all_stores` is false for some products.

## Q6: recommendation per Chain

- **REMA 1000: enrich from the Chain.** The web shop API gives REMA's own price, pack size and Unit Price for every promotional row in 4 requests, and matches 63 of 65 and 38 of 39 of this week's Offers. It cannot replace v2: it has no Circulars, it does not say which products form one Offer, and it shows next week's prices only once they start, which would break the Next-Week Warning. As an optional enrichment of v2 Offers it gives per-alternative sizes and Unit Prices for 44 of 47 Alternative Offers. It is undocumented and has no terms (robots.txt allows all; the Norwegian portal's terms forbid price analysis by competitors, which NemTilbud is not), so it must stay optional. An enrichment must run on or after an Offer's first day, because REMA's price appears only then.
- **Netto: keep Tjek.** Netto's only keyless Circular is Tjek's, which netto.dk itself shows. Salling Group's `leaflet-offers` needs a token from a portal that is offline.
- **Lidl: keep Tjek.** The leaflet API gives only title and price, for this week's food Circular (90 of 207 Offers), and nothing for next week yet. It adds no size or Unit Price, so it does not answer the variant question either.
- **Meny: enrich from the Chain.** The iPaper flipbook gives an EAN and pack size for every item and names the Offer, so it answers the variant question for 157 of 161 Offers. It cannot replace v2: no dates, no descriptions, and only the current week. It is a vendor format behind URLs that expire daily, so it must stay optional.
- **365discount: keep Tjek.** Coop's own offer APIs exist but need an approved subscription key; this issue does not apply for one. If Niels ever wants an official source, Coop's `paperoffers` is the only official Circular API found among the five Chains.

**What this means for #100 / ADR-0012.** ADR-0012 (proposed) adds the eTilbudsavis app API as an optional enrichment for variants. On 2026-12-18, the app API gave variants for REMA 1000 (131 of 137 Offers), Netto (140 of 338) and Meny (125 of 161), and none for Lidl or 365discount (#100). The Chains' own data covers REMA 1000 and Meny at least as well, with a size on every product. So the app API's unique value would be Netto alone. The enrichment port that #100 proposes (variants per v2 Offer id, optional, failure logged) fits all three sources, so the choice is per Chain:

- (a) the app API for all three Chains, as ADR-0012 says;
- (b) the Chains' own data for REMA 1000 and Meny, and the app API for Netto only;
- (c) the Chains' own data for REMA 1000 and Meny, and no variants for Netto, which drops the app API and its revocable key.

The rule ADR-0012 changes in ADR-0010 (a link gets its own Unit Price from assigned sizes inside the Offer's range) holds for any of these sources. Niels decides; no ADR is changed here.
