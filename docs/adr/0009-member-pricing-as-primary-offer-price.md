# Member Pricing as Primary Offer Price

Tjek/eTilbudsavis v2 exposes only a single `pricing.price` per upstream offer and encodes chain loyalty, app-only, and coupon prices exclusively in free-text `description` fields (e.g. Lidl Plus, Netto+, Coop membership discounts, and minimum-spend coupons). We deterministically parse **Member Requirements** and any lower member/app price during ingestion and store that lowest price as the primary `totalPrice` (with matching **Unit Price**) on a single canonical **Offer**, retaining the non-member promotional price alongside it when both exist.

## Considered Options

- **Two separate Offer rows (regular + member)**: Rejected because it breaks canonical deduplication (ADR-0008), duplicates cards and history entries, and splits app-only offers from dual-priced offers.
- **Per-Chain membership toggle in user settings**: Rejected for now to keep a personal app simple without extra settings state; can be added later because the non-member fallback price is preserved.

## Consequences

- Every downstream calculation — sorting, **Unit Price**, price history, **Price Verdict**, **Next-Week Warning**, **Watch**, **Shopping List**, and **Trip Plan** — uses the **Offer**'s primary (lowest) price uniformly, including minimum-spend coupons.
- When `description` states only a member **Unit Price** (e.g. `Pr. kg 5,00` on a 2 kg pack), ingestion derives the member total price only when pack size is unambiguous and the result is lower than the non-member price; if a **Member Requirement** is detected without a safely parseable lower price, ingestion keeps Tjek's `pricing.price` and flags the uncertainty for the detail sheet only.
- Compact mobile cards (`ProductOfferCard`) show only the primary price plus a calm **Member Requirement** marker on the metadata row (preserving ADR-0006's 1-signal budget), while `ProductDetailSheet` shows both prices and any unparsed-price note; **Shopping List**, **Trip Plan**, and **Watch Match** rows also surface the marker.
- Sync re-parses every fetched **Circular**, so current-week **Offers** pick up member pricing on the next sync. All other stored **Offers** — active and historical — are re-normalized by the backfill CLI (`npm run backfill` / `backfill:d1`) from the stored raw Tjek snapshot (`pricing.price` is the upstream price). Re-normalizing history on purpose keeps price history and **Price Verdict** medians on one consistent primary-price basis. Backfill then re-evaluates **Watches** for re-priced **Offers** and merges any new canonical duplicates (ADR-0008).
- Chains without a dedicated rule fall back to a generic chain app rule (`Kun med appen`, `Coop app`, `Pris med … app`): it records the **Member Requirement** and reads a lower price only when the text labels it as the app price; otherwise it keeps `pricing.price` and flags the price as unparsed.
