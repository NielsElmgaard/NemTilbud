/**
 * Seeds Products, and Offers linked to a Product set through
 * `offer_products` (ADR-0010).
 */
import type Database from "better-sqlite3";

export function insertProduct(
  sqlite: Database.Database,
  product: { id: string; name: string; brand: string | null },
): void {
  sqlite
    .prepare(
      `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'drikkevarer', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    )
    .run(product.id, product.name, product.id, product.brand);
}

export interface SeedOffer {
  id: string;
  chainId: string;
  productIds: string[];
  unitPrice: number;
  validFrom: string;
  validTo: string;
  title?: string;
  totalPrice?: number;
  packSizeDisplay?: string;
  /** Defaults to `drikkevarer`. */
  categoryId?: string;
  /** What `offers.product_id` still says; the Product set is the truth. */
  legacyProductId?: string;
}

export function insertOffer(sqlite: Database.Database, offer: SeedOffer): void {
  const circularId = `fake:${offer.id}`;
  sqlite
    .prepare(
      `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from,
         valid_to, raw_snapshot, first_synced_at, last_synced_at)
       VALUES (?, ?, 'fake', ?, 'Avis', ?, ?, '{}', ?, ?)`,
    )
    .run(
      circularId,
      offer.chainId,
      offer.id,
      offer.validFrom,
      offer.validTo,
      offer.validFrom,
      offer.validFrom,
    );
  sqlite
    .prepare(
      `INSERT INTO offers (id, chain_id, circular_id, source, external_id, title,
         total_price, valid_from, valid_to, product_id, category_id,
         unit_price_min, standard_unit, pack_size_display, raw_snapshot,
         first_synced_at, last_synced_at)
       VALUES (?, ?, ?, 'fake', ?, ?, ?, ?, ?, ?, ?, ?, 'l', ?, '{}', ?, ?)`,
    )
    .run(
      offer.id,
      offer.chainId,
      circularId,
      offer.id,
      offer.title ?? "Sodavand",
      offer.totalPrice ?? offer.unitPrice * 1.5,
      offer.validFrom,
      offer.validTo,
      offer.legacyProductId ?? null,
      offer.categoryId ?? "drikkevarer",
      offer.unitPrice,
      offer.packSizeDisplay ?? "1,5 l",
      offer.validFrom,
      offer.validFrom,
    );
  for (const productId of offer.productIds) {
    sqlite
      .prepare(`INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)`)
      .run(offer.id, productId);
  }
}
