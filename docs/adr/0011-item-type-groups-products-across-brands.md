---
status: accepted
---

# Item Type groups Products across Brands; Product stays Brand plus item type

Items without a **Brand** ("Flæskesteg Af Dansk Gris") were matched to one **Product** across **Chains**, while the same kind of item under a chain private label ("Coop ovnklar flæskesteg", "MADVÆRKET Flæskesteg") stayed a separate Product, so like items were compared across Chains only by accident (#93). We keep the definition of **Product** as Brand plus item type: an item without a Brand is one Product across Chains, and a chain private label is its own Product. Comparison across Brands, private labels and unbranded items goes through a new grouping above Product, the **Item Type** (Flæskesteg, Hel kylling, Appelsiner), which sits between Product and **Category**.

## Consequences

- A Product belongs to at most one Item Type. Broad ranges ("PÅLÆKKER Pålæg"), **Multi-item Offers** and most non-food Products have none, so an Item Type only groups items that can fairly be compared.
- Item Types come from a fixed list with keywords, the same deterministic pattern as Categories (ADR-0001). An **Alias Rule** can assign or correct a Product's Item Type. The list starts from fresh food, meat and fish, where items without a Brand and private labels meet.
- A chain private label is a **Brand** only when the title names it. Netto's "Hel dansk kylling" is an item without a Brand: the title cannot tell a private label from a branded item that leaves out its Brand, and the Item Type still compares it with "REMA 1000 Hel dansk kylling".
- The Offer detail view lists other current **Offers** of the same Item Type, ranked by **Unit Price** among those with the same unit; Offers priced per another unit (kr/stk against kr/kg) follow, unranked.
- A **Watch** can target an Item Type.
- The **Price Verdict** stays per Product. Falling back to the Item Type's history would change what a verdict means without saying so.
- Each Product linked to an **Alternative Offer** (ADR-0010) has its own Item Type.
- Each Item Type belongs to one **Category**, and its keywords give a Product the Item Type only when the Product has that Category, so the same word can name two Item Types (fresh "Rødkål" in Frugt & grønt, "Rødkål på glas" in Kolonial & konserves). A few whole Product names are pinned to an Item Type whatever their Category, and an Alias Rule still wins over both.

## Considered Options

- **One Product per Chain for items without a Brand.** This removes every accidental merge across Chains, but also the comparison across Chains that the app exists for, and it would still not compare private labels.
- **Merge private labels into the unbranded Product.** This breaks the Product definition: "Coop appelsiner" and "Appelsiner" would share a price history although nothing in the Circular says they are the same goods, and a Brand Watch on Coop would see unbranded Offers.
- **Finer Categories instead of a new term.** Categories serve browsing and broad Watches at department level. Splitting them down to Flæskesteg would multiply them and blur both uses.
- **Derive the Item Type from the item's head noun.** This covers more Products with no list to maintain, but compound nouns and loose titles would produce wrong groups that no one has confirmed.
