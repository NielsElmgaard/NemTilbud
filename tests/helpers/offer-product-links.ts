import type Database from "better-sqlite3";

export type OfferProductLink = { offerId: string; productId: string };

/** The Offer→Product links `offer_products` holds. */
export function storedOfferProductLinks(
  sqlite: Database.Database,
): OfferProductLink[] {
  return sqlite
    .prepare(
      `SELECT offer_id AS offerId, product_id AS productId FROM offer_products
       ORDER BY offer_id, product_id`,
    )
    .all() as OfferProductLink[];
}

/** The Offer→Product links `offer_products` should hold, read from `offers.product_id`. */
export function expectedOfferProductLinks(
  sqlite: Database.Database,
): OfferProductLink[] {
  return sqlite
    .prepare(
      `SELECT id AS offerId, product_id AS productId FROM offers
       WHERE product_id IS NOT NULL ORDER BY id, product_id`,
    )
    .all() as OfferProductLink[];
}

/**
 * Links every seeded Offer to the Product its `offers.product_id` names, as
 * D1 migration 0004 did for existing Offers (ADR-0010). For tests that seed
 * Offers with `product_id` alone; readers take an Offer's Products from
 * `offer_products`.
 */
export function linkSeededOffersToTheirProduct(
  sqlite: Database.Database,
): void {
  sqlite.exec(
    `INSERT OR IGNORE INTO offer_products (offer_id, product_id)
     SELECT id, product_id FROM offers WHERE product_id IS NOT NULL`,
  );
}
