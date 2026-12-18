# Chain API probes (issue #143)

Stdlib Python 3 scripts, plus one TypeScript helper, behind `docs/research/chain-apis.md`. They only read public endpoints, send no keys, tokens or cookies, pause a second between requests, and never touch the database. (The helper reads v2 through NemTilbud's Tjek adapter, at the adapter's own pace, as a sync does.)

The v2 side comes from NemTilbud's own Tjek adapter, so it is exactly what a sync reads, with the Unit Price the sync computes. Run the helper from the repo root, then the probes from this folder:

```sh
npx tsx scripts/research/chains/v2_unit_prices.ts rema-1000 > /tmp/v2-rema-1000.json
npx tsx scripts/research/chains/v2_unit_prices.ts lidl > /tmp/v2-lidl.json
npx tsx scripts/research/chains/v2_unit_prices.ts meny > /tmp/v2-meny.json
cd scripts/research/chains
```

| Script | Question | Requests | Run |
| --- | --- | ---: | --- |
| `v2_unit_prices.ts` | The v2 Circulars and Offers of one Chain, with NemTilbud's primary price and Unit Price | ~5 per Chain | see above |
| `probe_rema_week.py` | REMA 1000: one live week of `api.digital.rema1000.dk/api/v3/products` against v2 (overlap, `is_advertised` / `is_campaign`, `compare_unit_price`, next week, sizes) | 4 | `python3 probe_rema_week.py /tmp/v2-rema-1000.json /tmp/rema-week.json` |
| `probe_lidl_flyers.py` | Lidl: the Schwarz leaflet API behind lidl.dk's tilbudsavis against v2 | ~9 | `python3 probe_lidl_flyers.py /tmp/v2-lidl.json /tmp/lidl-flyers.json` |
| `probe_meny_ipaper.py` | Meny: the iPaper flipbook's shop items (EAN, size, printed Unit Price) against v2 | 4 | `python3 probe_meny_ipaper.py /tmp/v2-meny.json /tmp/meny-ipaper.json` |
| `probe_circular_pages.py` | Which service shows each Chain's Circular on its own website | 5 | `python3 probe_circular_pages.py /tmp/circular-pages.json` |
| `probe_routes.py` | Trust: do the developer portals and each route's host resolve, what an unauthenticated GET returns, robots.txt, earliest Wayback capture; Coop's anonymous API catalogue | ~45 | `python3 probe_routes.py /tmp/routes.json` |

`probe_rema_week.py` also writes the raw REMA assortment to `<out>.products.json`; `--offline` re-runs the analysis from that file without new requests.

`matching.py` holds what the probes share for matching a source's rows to v2 Offers: words, prices, Unit Price ranges, Alternative Offers and Danish calendar days. It is crude on purpose: the write-up lists by hand the wrong and missed matches that remain. `polite_http.py` is the shared GET with the pause and the request log.

Netto and 365discount have no probe of their own: their website shows Tjek's Circular (`probe_circular_pages.py`), which `v2_unit_prices.ts` already reads, and their own offer APIs answer 401 without a key (`probe_routes.py`).
