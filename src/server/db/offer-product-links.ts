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

/** A Product linked to an Offer, as readers need it. */
export interface LinkedProduct {
  id: string;
  name: string;
  brand: string | null;
  categoryId: string;
}

/**
 * A select column holding the ids of the Products an Offer links to through
 * `offer_products` (ADR-0010), read in the query that selects the Offer so a
 * reader needs no extra query per batch of Offers. Parse it with
 * {@link parseLinkedProductIds}.
 */
export const linkedProductIdsColumn = sql<string>`(
  SELECT json_group_array(linked.product_id)
  FROM offer_products AS linked
  WHERE linked.offer_id = ${offers.id}
)`;

/** The Product ids in a {@link linkedProductIdsColumn} value, sorted. */
export function parseLinkedProductIds(value: string | null): string[] {
  return value ? (JSON.parse(value) as string[]).sort() : [];
}

/**
 * Like {@link linkedProductIdsColumn}, holding each linked Product's id,
 * name, Brand and Category. Parse it with {@link parseLinkedProducts}.
 */
export const linkedProductsColumn = sql<string>`(
  SELECT json_group_array(json_object(
    'id', linked_product.id,
    'name', linked_product.name,
    'brand', linked_product.brand,
    'categoryId', linked_product.category_id
  ))
  FROM offer_products AS linked
  INNER JOIN products AS linked_product ON linked_product.id = linked.product_id
  WHERE linked.offer_id = ${offers.id}
)`;

/** The Products in a {@link linkedProductsColumn} value, sorted by id. */
export function parseLinkedProducts(value: string | null): LinkedProduct[] {
  return value
    ? (JSON.parse(value) as LinkedProduct[]).sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      )
    : [];
}

/**
 * The Product that stands for an Offer where a reader needs one (a fallback
 * Brand or Category, the Product a Watch Match or warning names): the first
 * by id, until a source says which alternative an Offer is mainly for.
 */
export function primaryLinkedProduct<T>(linked: readonly T[]): T | undefined {
  return linked[0];
}
