import { and, eq, inArray, isNotNull, ne, notInArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { BatchItem } from "drizzle-orm/batch";
import { chunkArray, D1_IN_CLAUSE_CHUNK_SIZE, type DrizzleDb } from "./database.js";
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
 * Links per multi-row insert: each row binds two parameters, so this many
 * rows bind as many parameters as an `IN` clause of
 * {@link D1_IN_CLAUSE_CHUNK_SIZE} items, below D1's limit.
 */
const LINK_ROWS_PER_INSERT = D1_IN_CLAUSE_CHUNK_SIZE / 2;

/** The Products an Offer links to (ADR-0010). */
export interface OfferProductSet {
  offerId: string;
  productIds: readonly string[];
}

/**
 * Statements that make `offer_products` hold exactly the given Product set
 * for each given Offer. Queue them after the statements that write those
 * Offers and Products.
 */
export function replaceOfferProductLinks(
  db: DrizzleDb,
  productSets: readonly OfferProductSet[],
): BatchItem<"sqlite">[] {
  const rows = productSets.flatMap(({ offerId, productIds }) =>
    [...new Set(productIds)].map((productId) => ({ offerId, productId })),
  );
  return [
    ...chunkArray([...new Set(productSets.map((set) => set.offerId))]).map(
      (chunk) =>
        db.delete(offerProducts).where(inArray(offerProducts.offerId, chunk)),
    ),
    ...chunkArray(rows, LINK_ROWS_PER_INSERT).map((chunk) =>
      db.insert(offerProducts).values(chunk),
    ),
  ];
}

const linkedToOther = alias(offerProducts, "linked_to_other");

/**
 * The ids of the Offers linked to `productId` alone, as a subquery: the
 * Offers that Product speaks for, where an Alternative Offer is for none of
 * its Products (ADR-0010).
 */
export function offersLinkedOnlyTo(db: DrizzleDb, productId: string) {
  return db
    .select({ id: offerProducts.offerId })
    .from(offerProducts)
    .where(
      and(
        eq(offerProducts.productId, productId),
        notInArray(
          offerProducts.offerId,
          db
            .select({ id: sql`${linkedToOther.offerId}` })
            .from(linkedToOther)
            .where(ne(linkedToOther.productId, productId)),
        ),
      ),
    );
}


/**
 * A statement that links every Offer linked to `fromProductId` to
 * `toProductId` as well, keeping the Offer's other links (ADR-0010). The
 * link to `fromProductId` goes when that Product is deleted.
 */
export function linkOffersOfProductTo(
  db: DrizzleDb,
  fromProductId: string,
  toProductId: string,
): BatchItem<"sqlite"> {
  return db
    .insert(offerProducts)
    .select(
      db
        .select({
          offerId: offerProducts.offerId,
          productId: sql<string>`${toProductId}`.as("product_id"),
        })
        .from(offerProducts)
        .where(eq(offerProducts.productId, fromProductId)),
    )
    .onConflictDoNothing();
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

/**
 * The one Product an Offer links to, or `undefined` for an unmatched Offer
 * and for an Alternative Offer, which is not for any one of its Products
 * (ADR-0010): a Shopping List entry added from it links to the Offer and
 * its Category only.
 */
export function soleLinkedProduct<T>(linked: readonly T[]): T | undefined {
  return linked.length === 1 ? linked[0] : undefined;
}
