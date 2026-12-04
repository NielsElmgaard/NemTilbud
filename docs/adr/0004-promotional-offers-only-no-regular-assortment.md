---
status: accepted
---

# Track promotional Offers only, excluding regular non-promotional assortments

We keep NemTilbud strictly focused on promotional **Offers** from weekly **Circulars** rather than ingesting everyday non-promotional shelf prices as a baseline for **Price Verdict** or search. Among our five target **Chains**, only REMA 1000 exposes an open full-assortment API (while Netto, Lidl, MENY, and 365discount do not), which would create asymmetric one-chain coverage—especially across private-label **Products**—bias **Trip Plan** and search toward REMA 1000, and add substantial matching noise to deterministic classification and **Alias Rules**. Instead, **Price Verdict** relies on accumulating rolling 12-month **Offer** history across all five **Chains**, and everyday groceries not on promotion are handled via free-text entries on the **Shopping List**; this can be revisited if broader multi-chain regular-price sources become available.
