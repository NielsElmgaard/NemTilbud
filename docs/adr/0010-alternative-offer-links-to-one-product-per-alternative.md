---
status: accepted
---

# An Alternative Offer links to one Product per alternative

A **Circular** title that lists alternatives ("Coca-Cola eller Fanta", "Tuborg Grøn eller Carlsberg Pilsner") used to become one combined **Product** named after the whole list, so these **Offers** rarely matched each other or the single-item **Products** they contain (#88). We now link an **Offer** to a set of **Products**, one per alternative, through an `offer_products` link table that replaces `offers.product_id`. The **Offer** itself stays one row, because the promotion is one price that applies to whichever alternative is bought.

## Consequences

- The **Unit Price** stays on the **Offer**, as a range when pack sizes differ ("400–750 g, max 22,50 kr./kg"), and every linked **Product**'s price history gets that Offer's Unit Price. The Tjek v2 API gives one size range per Offer and does not say which alternative has which size, so a per-alternative Unit Price would be a guess. A link can carry its own pack size later, if a source supplies one (see the Tjek v4 research issue).
- An alternative without a **Brand** of its own inherits the Brand of the nearest alternative before it, unless it starts with a capital letter in a title that is not all capitals: there a capital marks a Brand we do not know ("Anthon Berg chokoladeæske eller Spangsberg New Originals"). A missing Brand is cheaper than a wrong one, which causes a **Wrong Merge**.
- An alternative that is only a known **Brand** takes the item type of the last alternative ("Tuborg eller Carlsberg øl"). Other short alternatives keep their own text, because a shared item type cannot be told from a separate item ("Grimbergen, Jacobsen eller 1664 Blanc").
- An alternative is matched as an **Offer** with that text as its title would be. There is no extra rule for alternatives too vague to be a **Product**: "Økologisk hvidvin" becomes a Product, as a plain "Økologisk hvidvin" Offer already does. An alternative that only qualifies a shared head ("Glyngøre Tun i vand, olie eller tomat") becomes a Product with a single Offer: text alone cannot tell "olie" from a real item such as "piskefløde". The exception is a preparation word, from a fixed list such as "røget", "gravad" and "marinerede" (#98): when the last alternative starts with preparation words, an alternative that is only a preparation word takes the rest of it as its head, so "Varmrøget, koldrøget eller gravad laks" gives "varmrøget laks", "koldrøget laks" and "gravad laks". Nouns never take a head: "Fiskemandens Karry, krydder eller marinerede sild" keeps "krydder". "med eller uden" does not list alternatives.
- Readers treat the link as a set. A Product or Brand **Watch** matches when any linked **Product** or its Brand is the target. A **Next-Week Warning** needs one shared Product. Overlapping listings at the same **Chain** are duplicates (ADR-0008) only when their Product sets are equal.
- A **Shopping List** entry added from one Product's section of an Alternative Offer links to that Product. One added from the Offer card links to the Offer and its **Category** only, so the **Trip Plan** falls back to the Category for it.
- Migration is expand–contract, so the app works at every step. Every merge to `main` applies D1 migrations to production, so dropping the column comes last. A first D1 migration adds `offer_products` beside `offers.product_id` and fills it, and writers keep both in step while readers move to the link table. Each Offer then still has its one combined Product. The backfill then splits the Offers: a dry-run first, then an apply with a backup. Only after that apply does a second migration drop `offers.product_id`, which cannot be undone.
- The backfill does not move a Watch or Shopping List entry from a combined Product to one of its alternatives, which would silently watch Coca-Cola for someone who watched Fanta. It keeps the combined Product without Offers and lists the reference in the dry-run. Alias Rules keyed on a combined Product key are listed too, and are not deleted by cascade. A title-scoped Alias Rule that assigns a whole "eller" title to one Product still wins over the split.
- The Offer card shows the best **Price Verdict** among the linked **Products**: it flags that at least one alternative is a good deal, and the detail view shows which.
- Only the **Circular** title is split. The "eller" composite that a **Multi-item Offer** builds from its numbered items (#83) stays one **Product**.

## Considered Options

- **Split the Offer into one row per alternative at ingestion.** This leaves every reader of `offers.product_id` unchanged, but it breaks ADR-0008 (one row per real-world promotional Offer) and shows the same promotion as up to five Offers in every list, Shopping List and Trip Plan.
- **Keep the combined Product and add the link table only for lookups.** This gives two answers to "which Product is this Offer for" and keeps the combined Products that cause the problem.
