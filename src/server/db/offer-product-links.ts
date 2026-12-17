import { and, asc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { chunkArray, type DrizzleDb, queryInChunks } from "./database.js";
import { offerProducts, offers, products } from "./schema.js";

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

/** A Product linked to an Offer, as readers need it. */
export interface LinkedProduct {
  id: string;
  name: string;
  brand: string | null;
  categoryId: string;
}

/**
 * The Products each given Offer links to through `offer_products` (ADR-0010),
 * ordered by Product id. An Offer without links is absent from the map.
 */
export async function readOfferProducts(
  db: DrizzleDb,
  offerIds: readonly string[],
): Promise<Map<string, LinkedProduct[]>> {
  const rows = await queryInChunks([...new Set(offerIds)], (chunk) =>
    db
      .select({
        offerId: offerProducts.offerId,
        id: products.id,
        name: products.name,
        brand: products.brand,
        categoryId: products.categoryId,
      })
      .from(offerProducts)
      .innerJoin(products, eq(offerProducts.productId, products.id))
      .where(inArray(offerProducts.offerId, chunk))
      .orderBy(asc(offerProducts.offerId), asc(products.id))
      .all(),
  );
  const result = new Map<string, LinkedProduct[]>();
  for (const { offerId, ...product } of rows) {
    const list = result.get(offerId);
    if (list) {
      list.push(product);
    } else {
      result.set(offerId, [product]);
    }
  }
  return result;
}

/** Like {@link readOfferProducts}, giving only the Product ids. */
export async function readOfferProductIds(
  db: DrizzleDb,
  offerIds: readonly string[],
): Promise<Map<string, string[]>> {
  const linked = await readOfferProducts(db, offerIds);
  return new Map(
    [...linked].map(([offerId, list]) => [offerId, list.map((p) => p.id)]),
  );
}
