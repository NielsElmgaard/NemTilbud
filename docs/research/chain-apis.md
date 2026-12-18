# The Chains' own APIs as an Offer source

**Issue:** #143
**Probed:** 2026-12-18, 17:16–18:00 UTC; each section gives the time of its run. Public search the same day; sources are linked where they are used.
**Scripts:** `scripts/research/chains/` (stdlib Python and one `tsx` helper; no keys, tokens or cookies)
**Builds on:** [data-sources.md](data-sources.md), section 2 (REMA 1000 direct API, 2026-11-29), which this does not repeat, and the eTilbudsavis app API research of #100 (`etilbudsavis-app-variants.md`, PR #142).

Each answer is marked **found**, **not found by public search** or **unknown**. No company was contacted, and nothing was signed up for.

**Words.** "Flyer" (Lidl), "product" (REMA 1000, Lidl) and "shop item" (iPaper, for Meny) are the sources' own words for their records, as "variant" was in #100. A flyer is what NemTilbud calls a **Circular**. A source's product or shop item is a row of that source: it is not a NemTilbud **Product**, and it is not an **Offer**.

## Summary

| Chain | Official API for the Circular (Q1) | Best keyless route of the Chain's own (Q2) | What it gives (Q2, Q3) | Recommendation (Q6) |
| --- | --- | --- | --- | --- |
| REMA 1000 | not found by public search | found: web shop API `api.digital.rema1000.dk/api/v3` | The whole assortment in 4 requests. Every promotional price row has dates, `compare_unit_price` and a pack size. Matches 63 of 65 and 38 of 39 Offers of this week's Circulars. Next week's Offers appear only once they start. | **Enrich** |
| Netto | found, but not for the Circular: Salling Group's API needs a token, and its portal is offline | not found: netto.dk shows Tjek's Circular | — | **Keep Tjek** |
| Lidl | not found by public search | found: Schwarz leaflet API `endpoints.leaflets.schwarz/v4` | This week's food Circular only: title, brand and price per product. No size, no Unit Price. Matches 90 of the 207 Offers in "Lidl avis (uge 51)". | **Keep Tjek** |
| Meny | not found by public search | found: the iPaper flipbook behind ugensavis.meny.dk | 792 shop items for 157 of 161 Offers. All have a pack size and 781 an EAN-13, 768 print a Unit Price, and 741 name their Offer. | **Enrich** |
| 365discount | found, closed: Coop's API Management lists offer APIs behind a subscription key | not found: the 365avis is Tjek's | — | **Keep Tjek** |

- No Chain has a public, documented API for its weekly Circular. Two official catalogues list offer-like APIs, Salling Group's and Coop's, and both need a key, which this issue does not request.
- Every Chain's own website shows its Circular through a service that is not the Chain's own. Netto, REMA 1000 and 365discount use Tjek, Meny uses iPaper, and Lidl uses its parent group's leaflet service (`probe_circular_pages.py`). A Chain adapter would therefore not replace Tjek with the Chain for Netto or 365discount.
- Two Chain sources give a pack size for every product they list, which is #100's variant question: **REMA 1000** and **Meny**. Neither can replace v2. REMA 1000 shows next week's Offers only once they start, and it has no Circular. Meny shows only the flipbook that is live.
- **For #100 / ADR-0012:** if REMA 1000 and Meny are enriched from their own data, the app API's variants would add Netto (140 of 338 Offers on 2026-12-18, per #100), plus 365discount whenever v2 and the app list the same edition of its Circular. See the last section.

## Q1: official APIs

`probe_routes.py` (17:45 UTC) checks whether each portal's host resolves, and calls each API without a key.

**REMA 1000: not found by public search.** No developer portal answers for REMA 1000 Denmark: `developer.rema1000.dk` and `api.rema1000.dk` do not resolve. REMA 1000 Norway ran an API portal, `apiportal.rema.no`, which does not resolve today either. Its archived terms ([Wayback, 2025-04-05](https://web.archive.org/web/20250405012757id_/https://apiportal.rema.no/termsofuse)) name only "REMA 1000 i Norge AS", and its archived public API list was empty ([2025-03-30](https://web.archive.org/web/20250330034215id_/https://apiportal.rema.no/developer/apis?$top=50&$skip=0&skipWorkspaces=true&api-version=2022-04-01-preview)). Those Norwegian terms say the API is "available solely for the purpose of advertising REMA 1000's stores and products" and "may NOT be used by any competitors of REMA 1000 for the purposes of analysing … REMA 1000 pricing". Unknown: whether REMA 1000 Denmark has a partner API that is not public.

**Netto (Salling Group): found, but it does not cover the Circular.**

- **The portal is offline.** `developer.sallinggroup.com` does not resolve today. Its archived API reference ([Wayback, 2025-06-14](https://web.archive.org/web/20250614144921id_/https://developer.sallinggroup.com/api-reference)) lists Anti Food Waste, Product Suggestions (Bilka ToGo products only), Stores, Holidays and Jobs. None is the weekly Circular.
- **Access and terms.** Access is a bearer token from a project on the portal, with quotas of "Anti food waste 10,000 requests per day; Product suggestions 10,000 requests per month". The terms ([v1.0, Wayback 2022-03-21](https://web.archive.org/web/20220321092436id_/https://documents.sallinggroup.com/consent/salling_group_developer_program_terms_of_use_and_license_v1_0.pdf)) allow use "only … for the purpose of making the Data available on the Developer's Application" and forbid changing the data without written consent (§3.3). Access is free of charge, with a right to charge on 14 days' notice (§4).
- **An undocumented leaflet endpoint.** netto.dk's own JavaScript ([chunk 360](https://netto.dk/_next/static/chunks/360-1c549ca2429d0af7.js), read 2026-12-18) configures `sallingGroupApiUrl: "https://api.sallinggroup.com"` and `leafletOffers: "/v1/leaflet-offers"`. That endpoint is not in the catalogue, and without a token it answers HTTP 401, "This API resource requires authentication".

Unknown: whether the portal is gone for good, and whether `leaflet-offers` would be granted to a third party.

**Lidl: not found by public search.** `developer.lidl.dk` does not resolve, and no other developer programme was found. Unknown: whether Lidl or the Schwarz group offers partner access to its leaflet service.

**Meny (Dagrofa): not found by public search.** `developer.dagrofa.dk` and `api.dagrofa.dk` do not resolve. Dagrofa publishes apps ([App Store developer page](https://apps.apple.com/dk/developer/dagrofa/id871725274)), but no developer programme was found. Unknown: whether a partner API exists.

**365discount (Coop Danmark): found, closed.**

- **The catalogue.** Coop runs an Azure API Management portal, `coopapi.developer.azure-api.net`. Its landing page is the generated default. Its anonymous catalogue lists 9 APIs: Assortment, Core, Marketing v1.1, Offer API V2, Partner, Product, two Recipe APIs and Store.
- **Offer-like operations.** Marketing v1.1 has `GET /marketing/paperoffers`, `/marketing/etilbudsavispublications` and `/weeklyofferleaflet`. Offer API V2 has `/api/Offers/paperOffers` and `/api/Offers/memberOffers`.
- **Access.** The catalogue has two products. "Basic" requires approval and is "not intended to be used by developer, but only software clients". "Basic Trial" requires no approval and allows "10 calls/minute up to a maximum of 200 calls/week". Neither has terms.
- **Without a key.** `paperoffers` answers 401, "missing subscription key".

Unknown: which APIs the trial includes, the price, the terms, and whether `paperoffers` covers 365discount's Circular.

## Q2: the unofficial routes

`probe_circular_pages.py` (18:00 UTC) reads each Chain's tilbudsavis page and reports which services it names:

| Chain | Page | Names |
| --- | --- | --- |
| REMA 1000 | rema1000.dk/avis | Tjek (`squid-api.tjek.com`, dealer `11deC`); also `ipaper.io`, for content not checked |
| Netto | netto.dk/netto-avisen/ | Tjek (`squid-api.tjek.com`) |
| Lidl | lidl.dk tilbudsavis | Schwarz leaflets (`leaflets.schwarz`) |
| Meny | meny.dk/ugensavis | iPaper (`ugensavis.meny.dk`) |
| 365discount | 365discount.coop.dk/365avis/ | Tjek (its SDK, `sgn-sdk`), publication `caCv7uIQ` |

### REMA 1000: the web shop API (found)

`probe_rema_week.py`; REMA read at 17:17 UTC, v2 at 17:16 UTC. Counts of rows are distinct REMA price rows.

`GET /api/v3/products?per_page=1000&page=1..4` returns all 3,839 products (`per_page` stops at 1,000). Each product has one price row (3,707) or two (132). A row has `price`, `is_advertised`, `is_campaign`, `starting_at`, `ending_at`, `max_quantity`, `price_over_max_quantity`, `deposit`, `compare_unit` and `compare_unit_price`. There is no Circular: `/api/v3/offers` answers 405 (`probe_routes.py`), as `/newspapers` did on 2026-11-29 ([data-sources.md](data-sources.md)).

**What the flags mean (found).** Over all 3,971 rows, 3,635 have neither flag, 225 have both, 83 have `is_advertised` only and 28 have `is_campaign` only. The 308 products with an advertised row are exactly the 308 products labelled "Avisvare" (label 9001). In the probe week (13–23 December) there are 336 promotional rows:

| Flags | Rows | Batch items (`is_batch_item`) | Run longer than 60 days | Matched to a v2 Offer | … whose v2 text says "Partivare" | Meaning |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| advertised and campaign | 225 | 48 | 0 | 215 | 21 | An Offer in the Circular, with the Circular's dates |
| advertised only | 83 | 79 | 78 | 76 | 53 | An Offer in the Circular on a batch item ("Partivare"), priced until sold out: the row ends in January–March 2027 or 2099 |
| campaign only | 28 | 0 | 7 | 1 | 0 | An in-store campaign that is not in the Circular, e.g. Coca-Cola 33 cl at 3.50 since 25 October, beer at 12.50 |

So `is_advertised` means "in the Circular" and `is_campaign` means "time-limited". A source that wants only the Circular's Offers (ADR-0004) keeps rows with `is_advertised`. `is_campaign` alone would add in-store campaigns that are in no Circular.

**One week against v2.** Each v2 Offer was matched to REMA's promotional rows with overlapping dates and a shared word, at the same price. Weighed goods and multi-buys were matched on Unit Price instead, because their prices differ. REMA prices a weighed product at a nominal weight ("FLÆSKESTEG 1.45 KG" at 20.16 is 13.90/kg), while v2 gives a price per ½ kg (6.95). When several Offers claim a row, it stays with the Offer that shares the most words with it.

| v2 Circular | Offers | Matched | … on Unit Price | v2 only | Distinct REMA rows matched |
| --- | ---: | ---: | ---: | ---: | ---: |
| Uge 51A (13–19 Dec) | 65 | 63 | 2 | 2 | 205 |
| Uge 51B (17–23 Dec) | 39 | 38 | 5 | 1 | 88 |
| Uge 52 (20–23 Dec, starts in two days) | 29 | 14 | 2 | 15 | 43 |

Of the 336 promotional rows, 292 match a v2 Offer. A row can match Offers in two overlapping Circulars, so the per-Circular counts add up to more than 292.

- **v2 only, this week (3).**
  - "Premier Is" is a probe miss: REMA names the ices "SKILDPADDE IS" and "ASTRONAUT IS", with brand "TOMS".
  - REMA shows "Diciotto Primitivo Puglia" at 99 as an ordinary price without flags, from 13 December.
  - "Røde tulipaner" is not in REMA's assortment.
- **REMA only (44 rows).** 27 of the 28 campaign-only rows (not in the Circular, as above), plus 17 advertised rows. Checked by hand, 9 of the 17 belong to a v2 Offer the probe missed:
  - three fonds ("Fond eller REMA 1000 sauce");
  - three Toms ices ("Premier Is");
  - "HK. GRIS & KALV 4-7%", where "HK." is an abbreviation;
  - Maoam under "Haribo slikpose" and Dumle under "Fazer slikpose".

  For the other 8 no v2 Offer was found: Nordic Pilsner 6-pack, "HK. GRIS & KALV 8-12%", ribbenssteg, mørbrad, Tulip baconleverpostej and three Villa Borghetti wines. The rows are listed in the probe's `remaOnlyRows`.
- **Next week is not there until it starts (found).** 13 of Uge 52's 14 matched Offers match only rows that started before Uge 52: these are campaigns running to 26 December that Uge 52 repeats. 132 rows start after the probe day. 131 of them are the ordinary price that follows a campaign, and 1 is a campaign. A Circular's new prices appear only on its first day. For example, "HEL KYLLING 1350 GR." has one row, 54.95 until 19 December, while v2's Uge 52 sells it at 39 from 20 December (the probe's `v2Only` lists, for each unmatched Offer, the REMA rows sharing the most words with it).
- **Purchase limits agree.** Of the 142 matched rows with a `max_quantity`, 133 have the same limit in the v2 text ("Ved køb af flere end 6 stk. …").

### Lidl: the Schwarz leaflet API (found)

`probe_lidl_flyers.py`; leaflets read at 17:59 UTC, v2 at 17:32 UTC.

lidl.dk's tilbudsavis page links 8 flyers. `GET https://endpoints.leaflets.schwarz/v4/flyer?flyer_identifier=<slug>&region_id=0&region_code=0` returns each one with:

- its Circular dates (`startDate`, `endDate`, `offerStartDate`, `offerEndDate`);
- a PDF;
- `products`.

| Flyer | Offer dates | Products |
| --- | --- | ---: |
| `d-13-19-dec`, "Lidl avisen" | 13–19 Dec | 109 |
| `d-13-19-old`, "Lidl avisen" (a second edition) | 13–19 Dec | 101 |
| `d-20-23-dec`, "Lidl avisen" (next week) | 20–23 Dec | 0 |
| `nonfood-kw51`, `nonfood-kw52`, "Fast lav pris", "Julekatalog", "En magisk jul" | | 0 each |

A product has `productId`, `title`, `price` (a string), `brand` (142 of 210), `description` (79 of 210, e.g. a purchase limit), a category and a link to its lidl.dk product page. It has no size, no Unit Price and no dates of its own. In v2, 61 of the 207 Offers of "Lidl avis (uge 51)" start after the Circular's first day.

Of the 109 products, 108 match a v2 Offer on price and on the most shared words. Together the two editions match 90 of the 207 Offers of "Lidl avis (uge 51)", and 88 of the 207 Offers of "Weekendavis (uge 51)", which repeats them. The Offers they miss (listed in the probe's `notMatched`) are mostly non-food: flowers, Silvercrest, Parkside, Vileda. Some are food, such as Odense Nougat and Fin Carré.

Next week's flyer is listed with no products. Unknown: when its products appear.

### Meny: the iPaper flipbook (found)

`probe_meny_ipaper.py`; read at 17:59 UTC, v2 at 17:32 UTC.

`ugensavis.meny.dk` ("MENY uge 52") is an iPaper flipbook. Its page embeds three signed URLs to "enrichment" chunks (`cdn.ipaper.io/…/Enrichments/v1/…/Page1-11.json`). The signatures expire after about 24 hours, here at 2026-12-19 17:00 UTC. An enrichment is a hotspot on a page: 792 are shop items (type 13), and 110 are links with only a title (type 6).

A shop item has:

- `productId`, an EAN-13 for 781 of 792;
- `name`, `price` and `desc`, with the pack size and printed Unit Price: "Kk Piskefløde 36%. 500 ml (Literpris 13,90)" at 6.95;
- for 741 shop items, the Offer's title in parentheses at the end of `name`: "Kims Meny Chips (Kims Meny Chips eller Franske Kartofler)".

How the shop items link to v2:

- 643 shop items link to a v2 Offer by that title and the price, and 148 more by price and the most shared words. One, "Weekendmenu", links to none.
- 157 of v2's 161 Offers get shop items. The 4 without are "MERE TID I WEEKENDEN", "ROYAL GREENLAND DISKO BAY STORE REJER", "Børnemenu" and "NYTÅRSMENU".
- Shop items per Offer: 1 for 48 Offers, 2–5 for 72, and up to 57 for one Offer.

Unknown: whether next week's flipbook is published before it starts. ugensavis.meny.dk showed only the live one.

### Netto and 365discount (not found)

Netto and 365discount have no keyless route of their own. Their websites show Tjek's Circular (table above): 365discount's publication `caCv7uIQ` is the edition #100 found only in the app API. Their own offer APIs, `api.sallinggroup.com/v1/leaflet-offers` and Coop's `paperoffers`, answer 401 without a key (Q1).

Netto's product search runs on Algolia, index `prod_NETTO_PRODUCTS`, according to the public repo [bgarcevic/everydai](https://github.com/bgarcevic/everydai) (`pipelines/netto_pipeline.py`). It needs a search key from the website and was not probed. Whether it marks the Circular's Offers is **unknown**.

## Q3: pack size and Unit Price at the source

Found for REMA 1000 and Meny, not found for Lidl, and not applicable to Netto and 365discount (no route). Numbers are from the runs above (REMA 17:17 UTC, Meny 17:59 UTC).

| | REMA 1000 | Meny | Lidl |
| --- | --- | --- | --- |
| Pack size per row | all 336 promotional rows (`underline` starts with it: "285 GR. / EASIS") | all 792 shop items (in `desc`: ". 500 ml") | none |
| Unit Price per row | all 336 (`compare_unit_price`: kg 254, l 79, stk 3) | printed in `desc` on 768 of 792 | none |
| Inside NemTilbud's Unit Price range (±1 %) | 273 of 277 distinct rows matched on price; for 104 of 106 Offers, every row | 736 of 756 shop items with a printed Unit Price in NemTilbud's unit | — |
| Alternative Offers with ≥2 rows | 44 of 47 | 62 of 62 | — |
| … whose rows differ in Unit Price (REMA) or pack size (Meny) | 27 of 47 | 41 of 62 | — |

Both sources give a size for every row they list. The app API did not: REMA 1000 variants there lacked a size 35 % of the time (#100). Whether every alternative of an Alternative Offer is covered is not measured. That needs each row to be assigned to an alternative by the matching rules (ADR-0010).

**Meny's other 35 linked shop items.** Of the 791 linked shop items, 24 print no Unit Price. 11 print one in a unit other than NemTilbud's: deli Offers print a "Kg pris" equal to the per-piece price ("Kg pris 39,95Stk. pris 39,95").

**The disagreements, checked by hand:**

- **REMA 1000 (4 rows).**
  - One is a probe mismatch: "DRONNING MANDLER / LAKRIDS" was matched to a liquorice Offer.
  - Three are "REMA 1000 Rogn eller kippers". REMA's 92.31/kg is per drained weight (130 g), the same as the "Max. 92.31 pr. kg" printed in v2. NemTilbud's 60.00–63.16 uses the 190–200 g gross weight.
- **Meny (20 shop items).**
  - 16 are two beer and soda Offers: "TUBORG ELLER CARLSBERG" at 85 and "TUBORG CLASSIC, COCA-COLA ELLER MONSTER" at 79. Every shop item there prints the same "Max. literpris" (28.33 and 19.95), which is the Offer's maximum and not the shop item's own. NemTilbud has one value for each Offer (14.31 and 13.17).
  - Three are "GRØN BALANCE ØKOLOGISKE SURVARER", printed max 62.07/kg against NemTilbud's max 51.43.
  - One is "STORE APPELSINER", "Stk. pris v/5 stk. 3,99" against NemTilbud's 0.80/stk.

A Meny shop item's printed Unit Price can be the Offer's maximum and not its own, so a per-row Unit Price should be computed from the price and the row's pack size. Three of these disagreements look like errors in NemTilbud, not in the source: the kippers (drained weight), the survarer maximum and the oranges. They are outside this issue.

## Q4: shape: rows against Circulars and Offers

A Circular lists Offers. REMA 1000's API and Meny's flipbook list rows, one per sellable product. In the glossary's terms, per Chain with a route:

- **Circular.**
  - REMA 1000: not found. There is no list endpoint, and its advertised rows' date windows do not line up with v2's Circulars: Uge 51B is 17–23 December in v2 and 17–26 December in REMA.
  - Lidl: found. A flyer is a Circular, with dates.
  - Meny: partly. The flipbook is one Circular ("MENY uge 52"), but its enrichments carry no dates.
- **Offer.**
  - REMA 1000: unknown from REMA alone. Several REMA rows at one price in one window may be one Offer ("Coca-Cola, Fanta, Tuborg Squash eller Schweppes": 8 rows), or several Offers that happen to share a price (many rows at 12 kr.). REMA does not say which. Rebuilding Offers from REMA alone would mean guessing, and the guess would fail exactly where ADR-0008 and ADR-0010 depend on it.
  - Meny: found. Shop items name their Offer (741 of 792).
  - Lidl: not found. One product per row, with no grouping and no size.
- **ADR-0008 (deduplication).** A source of rows repeats a product across overlapping Circulars: REMA's campaign rows that run to 26 December match Offers in both Uge 51B and Uge 52. If the Chain's data only enriches a v2 Offer, keyed by that Offer, deduplication stays as it is.
- **ADR-0010 (one Product per alternative).** Rows are what ADR-0012 calls variants. Each alternative's Product would get the rows that the matching rules assign to it, and with them its own pack sizes and Unit Price on the `offer_products` link. REMA 1000 and Meny give a size for every row.
- **`CircularDataSource`.**
  - REMA 1000 cannot fill `fetchCirculars` (it has no Circulars) or `fetchOffers` (no grouping, and no next week).
  - Lidl can fill `fetchCirculars`, but `fetchOffers` only for this week's food Circular, without `rawQuantity` or per-Offer dates.
  - Meny could fill `fetchOffers` for the live Circular from shop items grouped by title, but without dates, descriptions or next week.
  - Netto and 365discount have nothing to fill it with.

  None of the five can replace the Tjek adapter without changing the port or losing upcoming Circulars, which the Next-Week Warning needs. As an enrichment, REMA 1000 and Meny fit the optional port that #100 proposed (variants per v2 Offer id), with no change to `CircularDataSource`.

## Q5: trust

`probe_routes.py` (17:45 UTC) and the sources linked in Q1.

| Route | Version in URL | Seen since (earliest Wayback capture) | Terms found | robots.txt of the API host | Without a key | Chain's own data |
| --- | --- | --- | --- | --- | --- | --- |
| REMA 1000 `api.digital.rema1000.dk/api/v3` | v3 (v1 on the same host; no v2) | Host and v3: 2025-02-06. The older `cphapp.rema1000.dk/api`, which rema1000.dk itself uses, since 2018-04-13: v1 2018, v2 2022-04-03, v3 2023-01-29 | not found for Denmark | `Disallow:` with no path, which allows all. rema1000.dk disallows `/api/*` on its own host. | 200, no rate-limit headers | found: REMA's web shop |
| Lidl `endpoints.leaflets.schwarz/v4/flyer` | v4 (v3 seen 2022-09-29) | Host 2022-08-11; v4 2023-01-29 | not found | none (404) | 200, no rate-limit headers | found: the Schwarz group's leaflet service |
| Meny `ugensavis.meny.dk` and `cdn.ipaper.io/…/Enrichments/v1/` | v1 in the enrichment path | ugensavis.meny.dk since 2022-08-08 | not found | ugensavis.meny.dk disallows `/*.js` and `/*.xml`, not the page. The chunks are on iPaper's CDN. | 200; chunk URLs signed, expire after ~24 h | found: Meny's data (EANs, printed Unit Prices) in iPaper's format |
| Netto `api.sallinggroup.com/v1/leaflet-offers` | v1 | never captured | Salling Group developer terms v1.0 (2022) | `Disallow: /`, except e-commerce search and CMS pages | 401, "requires authentication" | found |
| 365discount `api.cl.coop.dk/marketingapi/v1.1/marketing/paperoffers` | v1.1 | Host: one capture, 2017-06-07. Developer portal: 2024-10-03 | the portal's products have no terms | none (404) | 401, "missing subscription key". "Basic Trial": 10 calls a minute, 200 a week | found |
| For comparison: Tjek `squid-api.tjek.com/v2` | v2 | 2020-12-07 (v4 2021-05-11) | tjek.com/terms §8, sent as a `link` header | none (404) | 200 | no: an aggregator's copy, as #100 found |

No route sent a rate-limit header or a 429. All probes together, reruns included, sent fewer than 150 requests. The Python probes paused one second between requests; the v2 helper ran at the pace of the Tjek adapter, as a sync does.

**Is it the Chain's own data?**

- **REMA 1000: found.** The API serves REMA's web shop. Its purchase limits match the Circular's text for 133 of 142 rows. Its `compare_unit_price` equals the Unit Price printed in v2 even where NemTilbud's does not (kippers).
- **Meny: found.** The shop items carry Meny's EANs and printed Unit Prices, written by Meny into iPaper's format.
- **Lidl: found.** The flyer data comes from its parent group's leaflet service.

In all three cases the data is the Chain's own, not an aggregator's copy. Unknown: whether the web shop's prices equal the till's in every store. REMA's `is_available_in_all_stores` is false for some products.

## Q6: recommendation per Chain

- **REMA 1000: enrich from the Chain.**
  - The web shop API gives REMA's own price, pack size and Unit Price for every promotional row in 4 requests. It matches 63 of 65 and 38 of 39 of this week's Offers, and finds several REMA rows for 44 of 47 Alternative Offers.
  - It cannot replace v2. It has no Circulars, and it does not say which rows form one Offer. It shows next week's prices only once they start, which would break the Next-Week Warning.
  - It is undocumented and has no terms. Its robots.txt allows all. The Norwegian portal's terms forbid price analysis by competitors, which NemTilbud is not. So it must stay optional.
  - An enrichment must run on or after an Offer's first day, because REMA's price appears only then.
- **Netto: keep Tjek.** Netto's only keyless Circular is Tjek's, which netto.dk itself shows. Salling Group's `leaflet-offers` needs a token from a portal that is offline.
- **Lidl: keep Tjek.** The leaflet API gives only title and price, for this week's food Circular (90 of 207 Offers), and nothing for next week yet. It adds no size or Unit Price, so it does not answer the variant question either.
- **Meny: enrich from the Chain.**
  - The iPaper flipbook gives a pack size for every shop item and names the Offer, for 157 of 161 Offers.
  - It cannot replace v2: it has no dates, no descriptions, and only the live Circular.
  - It is a vendor format behind URLs that expire daily, so it must stay optional.
- **365discount: keep Tjek.** Coop's own offer APIs exist but need a subscription key, which this issue does not apply for. Coop's `paperoffers` is the only official Circular API found among the five Chains.

**What this means for #100 / ADR-0012.** ADR-0012 (proposed) adds the eTilbudsavis app API as an optional enrichment for variants. On 2026-12-18 (#100) the app API gave variants for:

- REMA 1000: 131 of 137 Offers;
- Netto: 140 of 338;
- Meny: 125 of 161;
- Lidl: none;
- 365discount: none through v2's ids. The app's own edition of the Circular had variants on all 124 Offers, but v2 listed the other edition.

The Chains' own data covers REMA 1000 and Meny at least as well, with a size on every row. What the app API adds beyond them is Netto, plus 365discount in a week when v2 and the app list the same edition. The enrichment port that #100 proposes (variants per v2 Offer id, optional, failure logged) fits all these sources, so the choice is per Chain:

- (a) the app API for every Chain it covers, as ADR-0012 says;
- (b) the Chains' own data for REMA 1000 and Meny, and the app API for Netto (and 365discount);
- (c) the Chains' own data for REMA 1000 and Meny, and no variants elsewhere, which drops the app API and its revocable key.

The rule that ADR-0012 changes in ADR-0010 still holds for any of these sources: a link gets its own Unit Price from assigned sizes that lie inside the Offer's range. Niels decides; no ADR is changed here.
