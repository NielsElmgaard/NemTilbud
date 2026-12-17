import type Database from "better-sqlite3";
import { expect } from "vitest";
import type { DrizzleDb } from "../../src/server/db/database.js";
import { offerProducts, offers } from "../../src/server/db/schema.js";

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

/** The stored links, after checking every Offer has exactly one. */
export function oneLinkPerOffer(sqlite: Database.Database): OfferProductLink[] {
  const links = storedOfferProductLinks(sqlite);
  const offerIds = (
    sqlite.prepare("SELECT id FROM offers ORDER BY id").all() as Array<{ id: string }>
  ).map((row) => row.id);
  expect(links.map((link) => link.offerId)).toEqual(offerIds);
  return links;
}

/** The column names of `offers`. */
export function offerColumns(sqlite: Database.Database): string[] {
  return (
    sqlite.prepare("PRAGMA table_info(offers)").all() as Array<{ name: string }>
  ).map((col) => col.name);
}

/** An Offer to seed, with the one Product it links to, if any. */
export type OfferWithProduct = typeof offers.$inferInsert & {
  productId?: string | null;
};

/**
 * Seeds Offers, each linked through `offer_products` to the one Product its
 * `productId` names (ADR-0010).
 */
export async function insertOffersWithProduct(
  db: DrizzleDb,
  seeds: OfferWithProduct | readonly OfferWithProduct[],
): Promise<void> {
  const rows: readonly OfferWithProduct[] = Array.isArray(seeds) ? seeds : [seeds];
  if (rows.length === 0) {
    return;
  }
  await db.insert(offers).values(rows.map(({ productId: _, ...offer }) => offer));
  const links = rows.flatMap((row) =>
    row.productId ? [{ offerId: row.id, productId: row.productId }] : [],
  );
  if (links.length > 0) {
    await db.insert(offerProducts).values(links);
  }
}
