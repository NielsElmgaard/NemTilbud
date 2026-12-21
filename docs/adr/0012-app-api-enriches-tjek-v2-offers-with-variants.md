---
status: accepted
---

# The eTilbudsavis app API enriches Tjek v2 Offers with variants

Tjek v2 stays the only `CircularDataSource` (ADR-0003), and the sync reads the eTilbudsavis app's backend (`etilbudsavis.tjek.com`) only as an optional enrichment: for each **Offer** it fetches the variants, the catalogue products the Offer covers with name and pack size, by the same Offer id (#100, [research](../research/etilbudsavis-app-variants.md)). Variants cover a quarter of Offers and none at Lidl, the app's own Offer list merges Offers across **Circulars**, and its key belongs to the app, so Tjek can revoke it and its terms (§8) do not allow this use; an optional source keeps the sync working when that happens.

## Consequences

- A failed enrichment is logged and does not fail that **Chain**'s sync.
- Variants are read during the sync or never: `offerProducts` is empty once an Offer expires, so missed variants cannot be backfilled.
- 365discount gets variants only when v2 and the app list the same edition of a Circular; on 2026-12-18 they did not.
- A variant is not an alternative: an **Alternative Offer** often has more variants than alternatives. A variant is matched to a **Product** as an alternative's text is (ADR-0010), and kept only when that Product is one of the Offer's alternatives. The Offer still links to one Product per alternative.
- This replaces one rule of ADR-0010, "The Unit Price stays on the Offer", and ADR-0010 is amended to match. The `offer_products` link gets the pack sizes of the variants assigned to it, and with them its own **Unit Price**, when those sizes lie inside the Offer's size range and the Offer is not sold by weight. Every other link keeps the Offer's Unit Price.
- The app API key is a secret of the sync workflow, not a constant in the code.

## Considered Options

- **The Chains' own data for REMA 1000 and Meny**, with the app API for Netto and 365discount or with no variants there (#143, [research](../research/chain-apis.md)). It gives a pack size on every row, but each Chain needs its own integration, and its rows must be matched to Offers, where the app API shares v2's Offer ids. It can be added later behind the same optional enrichment if missing sizes (35 % of REMA 1000's variants) turn out to matter.
- **Keep the Unit Price on the Offer** (ADR-0010). Right while no source says which alternative has which size; the app API now says so for a quarter of Offers.
- **The app API replaces v2, which stays as a fallback adapter.** Two full adapters must produce the same Circulars and Offers, and they disagree on which Offers exist (merged across Circulars, two 365discount editions). A fallback that rarely runs rots.
- **The app API alone is primary.** All ingestion would rest on a revocable key, for data that only a quarter of Offers have.
