# Canonical Offer Deduplication at Ingestion

Chains frequently publish overlapping **Circulars** (e.g. a weekly Circular alongside a weekend Circular, a non-food Circular, or a two-week specialty Circular) that repeat identical Offers under distinct upstream offer IDs. We deduplicate overlapping **Offers** for the same **Chain** at ingestion in `SyncService` — matching on `productId` (fallback normalized title), pack size/unit price, and `totalPrice` with overlapping validity periods — rather than storing duplicate rows and deduplicating independently in each read path.

## Consequences

- `offers` holds one canonical row per real-world promotional Offer within an overlapping validity window, so **Watch Matches**, `/api/offers`, **Price Verdict** history, and **Trip Plan** automatically stay free of duplicate circular listings.
- Existing canonical offer IDs are preserved across syncs so `shopping_list_entries` and `watch_matches` references remain stable; when merging new overlapping listings in the same sync, non-food=false, longest validity window, and earliest `publishedAt` win, and the stored validity window expands to the union (`min(validFrom)`..`max(validTo)`).
- Repeated offers across *non-overlapping* periods (e.g. consecutive weeks) remain distinct **Offers** so price history and **Next-Week Warnings** remain accurate.
- `SyncService` also reconciles pre-existing duplicate rows per **Chain** (repointing `shopping_list_entries` and merging `watch_matches` before deleting redundant rows), keeping both local SQLite and Cloudflare D1 clean automatically.
