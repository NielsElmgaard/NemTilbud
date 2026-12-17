import { and, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { chunkArray, type DrizzleDb } from "./database.js";
import { offerProducts, offers } from "./schema.js";

/**
 * Replaces the links of the Offers that `whichOffers` selects with the one
 * link each Offer's `product_id` names.
 */
function mirrorLinksOf(db: DrizzleDb, whichOffers: SQL): BatchItem<"sqlite">[] {
  return [
    db
      .delete(offerProducts)
      .where(
        inArray(
          offerProducts.offerId,
          db.select({ id: offers.id }).from(offers).where(whichOffers),
        ),
      ),
    db.insert(offerProducts).select(
      db
        .select({
          offerId: offers.id,
          productId: sql<string>`${offers.productId}`.as("product_id"),
        })
        .from(offers)
        .where(and(whichOffers, isNotNull(offers.productId))),
    ),
  ];
}

/**
 * Statements that make `offer_products` hold exactly the link
 * `offers.product_id` names for each given Offer (expand step of ADR-0010).
 * Queue them after the statements that write those Offers' `product_id`.
 */
export function mirrorOfferProductLinks(
  db: DrizzleDb,
  offerIds: readonly string[],
): BatchItem<"sqlite">[] {
  return chunkArray([...new Set(offerIds)]).flatMap((chunk) =>
    mirrorLinksOf(db, inArray(offers.id, chunk)),
  );
}

/**
 * Like {@link mirrorOfferProductLinks}, for every Offer whose `product_id` is
 * `productId` once the preceding statements have run.
 */
export function mirrorOfferProductLinksForProduct(
  db: DrizzleDb,
  productId: string,
): BatchItem<"sqlite">[] {
  return mirrorLinksOf(db, eq(offers.productId, productId));
}
