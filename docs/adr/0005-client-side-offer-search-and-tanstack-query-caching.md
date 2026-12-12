---
status: accepted
---

# Client-side Offer search/filtering and TanStack Query in-memory caching

We execute **Offer** free-text search (`q`), **Category** filtering, "Kun gode tilbud" (`goodOffersOnly`) filtering, and sorting client-side over cached **Product** groups using a shared pure module (`src/shared/offer-filtering.ts`) consumed identically by both the browser and the backend **Offers** API, backed by `@tanstack/react-query` configured in-memory with `staleTime: Infinity` and `refetchOnWindowFocus: false`. Rather than debouncing server searches, adding SQLite FTS5, adding a backend cache/ETag layer, or persisting browser cache in `localStorage`/`IndexedDB`, keeping the full active-window payload (~860 **Offers**) in memory eliminates per-keystroke HTTP latency, request race conditions, initial-mount double-fetches, and redundant **Shopping List** reloads while keeping `GET /api/offers?q=...` working identically for API callers.

Because **Next-Week Warnings** depend on upcoming **Offers** filtered by active **Chains** and non-food visibility (whereas **Price Verdicts** are **Chain**-independent), the TanStack Query key for `GET /api/offers` is scoped to `(window, activeChainIds, includeNonFood)` so switching between current and upcoming **Circular** windows serves cached windows instantaneously while **Chain** or non-food changes fetch accurate warnings. Freshness is maintained through explicit `QueryClient` invalidation after **Circular** syncs, **Alias Rule** merges/reassignments, and settings updates rather than background polling, and `<App />` supports an isolated `QueryClient` per mount so automated tests never share cache state.
