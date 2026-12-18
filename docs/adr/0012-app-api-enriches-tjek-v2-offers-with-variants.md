---
status: proposed
---

# The eTilbudsavis app API enriches Tjek v2 Offers with variants

The eTilbudsavis app's backend (`etilbudsavis.tjek.com`) lists the catalogue products an **Offer** covers, with name and pack size, which Tjek v2 does not (#100, [research](../research/etilbudsavis-app-variants.md)). We keep Tjek v2 as the only `CircularDataSource` (ADR-0003) and read the app API as an optional enrichment during the sync: after the Offers are fetched, their variants are read by the same Offer ids, and a failure there is logged without failing the **Chain**. Variants cover a quarter of Offers and none at Lidl, the app's own Offer list merges Offers across **Circulars**, and its key is the app's own, which Tjek can revoke and whose terms (§8) do not allow this use. Niels accepts that risk; making the source optional keeps the sync working when it ends.

## Consequences

- Variants are read during the sync or never: `offerProducts` is empty once an Offer expires, so missed variants cannot be backfilled.
- 365discount gets variants only when v2 and the app list the same edition of a Circular; on 2026-12-18 they did not.
- A variant is a catalogue product, not an alternative from the title: an Alternative Offer often has more variants than alternatives. Each variant is matched as an alternative's text is (ADR-0010), and its pack size and **Unit Price** would live on the `offer_products` link. This supersedes ADR-0010's "the Unit Price stays on the Offer" for Offers whose variants have a size inside the Offer's size range and are not sold by weight; all other Offers keep the Offer's Unit Price.
- The app API key is a secret of the sync workflow, not a constant in the code.

## Considered Options

- **The app API replaces v2, which stays as a fallback adapter.** Two full adapters must produce the same Circulars and Offers and disagree on which Offers exist (merged across Circulars, two 365discount editions), and a fallback that rarely runs rots.
- **The app API alone is primary.** All ingestion would rest on a revocable key, for data that only a quarter of Offers have.
