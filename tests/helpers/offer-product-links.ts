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
