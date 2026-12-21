import { and, eq, getTableColumns, inArray, ne, notInArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { BatchItem } from "drizzle-orm/batch";
import type { UnitPriceValues } from "../../shared/product-unit-price.js";
import { coveringUnitPrice } from "../normalization/link-pack-size.js";
import { chunkArray, D1_IN_CLAUSE_CHUNK_SIZE, type DrizzleDb } from "./database.js";
import { offerProducts, offers } from "./schema.js";

/**
 * Links per multi-row insert: each row binds one parameter per column, so
 * this many rows bind at most as many parameters as an `IN` clause of
 * {@link D1_IN_CLAUSE_CHUNK_SIZE} items, below D1's limit.
 */
const LINK_ROWS_PER_INSERT = Math.floor(
  D1_IN_CLAUSE_CHUNK_SIZE / Object.keys(getTableColumns(offerProducts)).length,
);

/** The Products an Offer links to (ADR-0010). */
export interface OfferProductSet {
  offerId: string;
  productIds: readonly string[];
  /**
   * The Unit Price of each Product that has its own in the Offer (ADR-0012).
   * A Product left out is stored without one.
   */
  unitPrices?: ReadonlyMap<string, UnitPriceValues>;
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
  const rows = productSets.flatMap(({ offerId, productIds, unitPrices }) =>
    [...new Set(productIds)].map((productId) => {
      const own = unitPrices?.get(productId);
      return {
        offerId,
        productId,
        unitPriceMin: own?.unitPriceMin ?? null,
        unitPriceMax: own?.unitPriceMax ?? null,
        packSizeDisplay: own?.packSizeDisplay ?? null,
      };
    }),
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

const linkedToTarget = alias(offerProducts, "linked_to_target");

/**
 * Statements that link every Offer linked to `fromProductId` to
 * `toProductId` as well, keeping the Offer's other links (ADR-0010). The
 * link to `fromProductId` goes when that Product is deleted. A new link takes
 * over the Unit Price of the one it replaces; where the Offer was linked to
 * both, the link gets the range covering both, or none if either had none.
 */
export async function linkOffersOfProductTo(
  db: DrizzleDb,
  fromProductId: string,
  toProductId: string,
): Promise<BatchItem<"sqlite">[]> {
  const linkedToBoth = await db
    .select({ from: offerProducts, to: linkedToTarget })
    .from(offerProducts)
    .innerJoin(
      linkedToTarget,
      and(
        eq(linkedToTarget.offerId, offerProducts.offerId),
        eq(linkedToTarget.productId, toProductId),
      ),
    )
    .where(eq(offerProducts.productId, fromProductId))
    .all();
  const coveringLinks = linkedToBoth
    // A target without its own stays without.
    .filter(({ to }) => to.unitPriceMin !== null)
    .map(({ from, to }) => ({
      offerId: to.offerId,
      productId: toProductId,
      ...coveringUnitPrice(from, to),
    }));

  const linkStatement = db
    .insert(offerProducts)
    .select(
      db
        .select({
          offerId: offerProducts.offerId,
          productId: sql<string>`${toProductId}`.as("product_id"),
          unitPriceMin: offerProducts.unitPriceMin,
          unitPriceMax: offerProducts.unitPriceMax,
          packSizeDisplay: offerProducts.packSizeDisplay,
        })
        .from(offerProducts)
        .where(eq(offerProducts.productId, fromProductId)),
    )
    .onConflictDoNothing();
  return [
    linkStatement,
    ...chunkArray(coveringLinks, LINK_ROWS_PER_INSERT).map((chunk) =>
      db
        .insert(offerProducts)
        .values(chunk)
        .onConflictDoUpdate({
          target: [offerProducts.offerId, offerProducts.productId],
          set: {
            unitPriceMin: sql`excluded.unit_price_min`,
            unitPriceMax: sql`excluded.unit_price_max`,
            packSizeDisplay: sql`excluded.pack_size_display`,
          },
        }),
    ),
  ];
}

/**
 * A Product linked to an Offer, as readers need it. Its Unit Price and pack
 * size are the link's own, null when it has none: `productUnitPrice` gives
 * those that apply.
 */
export interface LinkedProduct extends UnitPriceValues {
  id: string;
  name: string;
  brand: string | null;
  categoryId: string;
  /** The Product's Item Type (ADR-0011), or null when it has none. */
  itemTypeId: string | null;
  itemTypeName: string | null;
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
 * name, Brand, Category, Item Type and own Unit Price. Parse it with {@link parseLinkedProducts}.
 */
export const linkedProductsColumn = sql<string>`(
  SELECT json_group_array(json_object(
    'id', linked_product.id,
    'name', linked_product.name,
    'brand', linked_product.brand,
    'categoryId', linked_product.category_id,
    'itemTypeId', linked_product.item_type_id,
    'itemTypeName', linked_item_type.name,
    'unitPriceMin', linked.unit_price_min,
    'unitPriceMax', linked.unit_price_max,
    'packSizeDisplay', linked.pack_size_display
  ))
  FROM offer_products AS linked
  INNER JOIN products AS linked_product ON linked_product.id = linked.product_id
  LEFT JOIN item_types AS linked_item_type
    ON linked_item_type.id = linked_product.item_type_id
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
