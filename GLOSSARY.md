# NemTilbud

A personal, unified promotional flyer for Danish grocery chains that tracks offer price history, highlights cross-chain bargains, and watches for target deals.

## Language

**Chain**:
A Danish grocery retail chain (e.g. Rema 1000, Netto, Lidl, Meny, 365discount) whose national weekly **Circular** is tracked.
_Avoid_: Store, supermarket, shop, retailer, branch

**Circular**:
A **Chain**'s periodic promotional flyer covering a defined validity window (current or upcoming week), containing a set of **Offers**.
_Avoid_: Flyer, catalog, pamphlet, newspaper

**Non-food Circular**:
A **Circular** the **Chain** publishes for non-food goods. Being listed in one makes an **Offer** non-food unless its **Product** belongs in a food **Category** or an **Alias Rule** says otherwise; the signal survives deduplication with an **Offer** from a regular **Circular**.
_Avoid_: Nonfood flyer, specialty catalog

**Offer**:
A single canonical promotional price for one **Product**, or for each of several alternative **Products** (at a given pack size and total price) at a **Chain** within a validity period, deduplicated across overlapping **Circulars**, with a **Unit Price**, **Category**, and an optional **Member Requirement** (with a non-member promotional fallback price when both exist).
_Avoid_: Deal, discount, promo, item

**Multi-item Offer**:
An **Offer** whose **Circular** title names only a **Brand** while its text lists several distinct items under the same promotion (e.g. `LIVARNO` covering a towel and a bath towel); its **Product** is named after all the listed items, not after the **Brand** alone.
_Avoid_: Bundle, combo deal, brand-only offer

**Alternative Offer**:
An **Offer** whose **Circular** title lists alternatives (e.g. `Coca-Cola eller Fanta`), any one of which can be bought at the promotional price, and which therefore belongs to one **Product** per alternative.
An alternative whose own text names no **Category** takes the **Offer**'s **Category** (e.g. `Guld` in a cheese **Offer**, or `Crudo 2025` in a wine **Offer**); any other alternative keeps the **Category** its own text gives.
_Avoid_: Eller-tilbud, combined offer, variant offer

**Variant**:
An item in eTilbudsavis' catalogue that an **Offer** covers, with a name and often a pack size and image (e.g. `SØDMÆLK 3,5%`, 1 l). It is not an alternative, which comes from the **Circular** title of an **Alternative Offer**: one alternative can have several variants or none. It is not a **Product** either, and never creates one.
_Avoid_: Alternative, flavour, SKU

**Member Requirement**:
A **Chain** loyalty condition required to obtain an **Offer**'s primary price — such as using a chain app, activating a digital coupon, holding a paid membership, or meeting a minimum basket spend.
_Avoid_: Loyalty tag, app-only flag, coupon badge, club condition

**Product**:
A canonical grocery item identified by **Brand** and specific item type or flavor line across pack sizes and **Chains** (e.g. Lurpak Smør across 200g and 250g packs, while Arla Letmælk and Arla Sødmælk — and chain private labels — remain distinct **Products** in the same **Category**); an item sold without a **Brand** (e.g. Kartofler) is one **Product** across **Chains**, separate from any chain private label of the same item, used to compare **Offers** and track price history via **Unit Price**.
A vintage year does not make a different **Product**: Barolo 2021 and Barolo 2022 are one **Product**, compared by price history, while each **Offer** keeps its vintage in its title.
_Avoid_: SKU, article, vare

**Item Type**:
A generic kind of grocery item (e.g. Flæskesteg, Hel kylling, Appelsiner) grouping **Products** across **Brands**, chain private labels and items without a **Brand**, so that like items can be compared across **Chains**; it sits between **Product** and **Category**. A **Product** belongs to at most one **Item Type**; one that fits none, such as a broad range or a non-food item, has none.
Each **Item Type** belongs to one **Category** (Category › Item Type › Product), and keywords give a **Product** an Item Type only in that Category; "Rødkål" is fresh red cabbage in Frugt & grønt, "Rødkål på glas" sits in Kolonial & konserves.
_Avoid_: Commodity, product group, varetype

**Wrong Merge**:
Two **Offers** for different **Products** that are matched to the same **Product**.
_Avoid_: False positive, over-merge, false match

**Missed Merge**:
Two **Offers** for the same **Product** that are matched to different **Products**.
_Avoid_: False negative, under-merge, duplicate Product

**Brand**:
A product manufacturer or label (e.g. Arla, Lurpak, Änglamark) used to identify **Products** and as a target for a **Watch**.
_Avoid_: Maker, producer, mærke

**Category**:
A normalized grocery classification (e.g. Skrabeæg, Mælk) grouping **Products** — including chain-specific private labels — for browsing, cross-brand comparison, and broad **Watches**.
_Avoid_: Department, aisle, group, tag

**Unit Price**:
The normalized price of an **Offer** expressed per standard unit (kr/kg, kr/l, or kr/stk), enabling fair comparison of **Offers** with different pack sizes across **Chains** and over time. A **Product** in an **Alternative Offer** can have its own, when **Variants** tell its pack size; otherwise the **Offer**'s applies to it.
_Avoid_: Kilopris, comparison price

**Price Verdict**:
An assessment of an **Offer**'s **Unit Price** compared against the rolling 12-month historical median **Unit Price** for that **Product** (alongside historical min/max), shown as neutral when fewer than 3 historical data points exist; for an **Alternative Offer**, the best of its **Products**' verdicts.
_Avoid_: Deal score, rating, discount percentage

**Next-Week Warning**:
A notice on a current **Offer** (or **Shopping List** entry) indicating that a cheaper **Offer** for the same **Product** — or, at a softer level, the same **Category** — is already published in an upcoming **Circular**.
_Avoid_: Future alert, wait banner

**Watch**:
A user-defined monitoring rule targeting a **Product**, **Brand**, **Item Type**, **Category**, or free-text keyword, triggered when a matching **Offer** appears in selected **Chains** (optionally under a max total price or max **Unit Price**).
_Avoid_: Alert rule, tracker, subscription, overvågning

**Watch Match**:
An in-app notification record created when a newly ingested **Offer** satisfies an active **Watch**, trackable as unread/seen and convertible into a **Shopping List** entry.
_Avoid_: Notification, hit, alert

**Shopping List**:
The user's unified purchase-planning list containing both free-text entries (which can later be linked to an **Offer**) and offer-backed entries that display the chosen **Offer** (with **Chain**, price, and quantity) while retaining their link to the underlying **Product** or **Category** for cross-chain **Trip Plan** optimization.
_Avoid_: Cart, basket, checklist

**Trip Plan**:
An optimized assignment of **Shopping List** entries across at most a user-chosen number of **Chains** (selected from the active **Chains**), ranked by a configurable priority (e.g. maximum item coverage first vs. lowest checkout total), surfacing any uncovered items and top alternative combinations; applying a **Trip Plan** updates the chosen **Offer** on covered **Shopping List** entries while leaving uncovered entries untouched.
_Avoid_: Route, store split, shopping optimization

**Alias Rule**:
A user-confirmed mapping that permanently merges two **Products** or assigns a raw circular title to a canonical **Product** or **Category**, applied automatically on future **Circular** imports.
_Avoid_: Override, manual fix, regex rule
