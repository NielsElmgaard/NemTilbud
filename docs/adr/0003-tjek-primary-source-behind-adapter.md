---
status: accepted
---

# Tjek API as primary CircularDataSource behind an adapter interface

We use Tjek / eTilbudsavis v2 (`api.etilbudsavis.dk/v2`) as our initial **Circular** and **Offer** ingestion source for all five target **Chains**, isolated behind a `CircularDataSource` adapter interface rather than coupling the domain model directly to Tjek's schema. Live verification confirmed full coverage (885 weekly offers plus upcoming circulars/offers) without authentication, while Tjek's commercial terms carry a long-term restriction risk that the adapter lets us mitigate later by plugging in direct chain adapters (such as `api.digital.rema1000.dk/api/v3`).
