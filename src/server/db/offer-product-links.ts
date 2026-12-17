import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { chunkArray, type DrizzleDb } from "./database.js";
import { offerProducts, offers } from "./schema.js";

/**
 * Statements that make `offer_products` hold exactly the link
 * `offers.product_id` names for each given Offer (expand step of ADR-0010).
 * Queue them after the statements that write those Offers' `product_id`, in
 * the same batch.
 */
export function mirrorOfferProductLinks(
  db: DrizzleDb,
  offerIds: readonly string[],
): BatchItem<"sqlite">[] {
  return chunkArray([...new Set(offerIds)]).flatMap((chunk) => [
    db.delete(offerProducts).where(inArray(offerProducts.offerId, chunk)),
    db.insert(offerProducts).select(
      db
        .select({
          offerId: offers.id,
          productId: sql<string>`${offers.productId}`.as("product_id"),
        })
        .from(offers)
        .where(and(inArray(offers.id, chunk), isNotNull(offers.productId))),
    ),
  ]);
}

/**
 * Like {@link mirrorOfferProductLinks}, for every Offer whose `product_id` is
 * `productId` once the preceding statements have run.
 */
export function mirrorOfferProductLinksForProduct(
  db: DrizzleDb,
  productId: string,
): BatchItem<"sqlite">[] {
  return [
    db
      .delete(offerProducts)
      .where(
        inArray(
          offerProducts.offerId,
          db
            .select({ id: offers.id })
            .from(offers)
            .where(eq(offers.productId, productId)),
        ),
      ),
    db.insert(offerProducts).select(
      db
        .select({
          offerId: offers.id,
          productId: sql<string>`${offers.productId}`.as("product_id"),
        })
        .from(offers)
        .where(eq(offers.productId, productId)),
    ),
  ];
}
