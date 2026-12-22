import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { type AppDatabase, createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { ProductsResponse } from "../../src/shared/types.js";
import { storedOfferProductLinks } from "../helpers/offer-product-links.js";

/**
 * The drink Shaker and Netto's non-food shaker are two Products (#177). The
 * Offers are the three that shared `prod:shaker` in production.
 */

const NOW = new Date("2026-11-30T10:00:00.000Z");
const WEEK_49_WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

interface ShakerOffer {
  chainId: string;
  title: string;
  description: string;
  isNonFood: boolean;
}

const COOP_365: ShakerOffer = {
  chainId: "365discount",
  title: "Royal Club eller Shaker",
  description: "27,5-33 cl. Literpris maks. 47,27 + pant. 1 flaske/dåse.",
  isNonFood: false,
};
const MENY: ShakerOffer = {
  chainId: "meny",
  title: "SHAKER ELLER ROYAL CLUB",
  description: "Flere varianter. 27,5-33 cl. Max. literpris 43,64.",
  isNonFood: false,
};
const NETTO: ShakerOffer = {
  chainId: "netto",
  title: "Shaker eller rund bakke",
  description: "Flere farver.",
  isNonFood: true,
};
const NETTO_REGULAR: ShakerOffer = { ...NETTO, isNonFood: false };

/** Each chain has one Circular with one Offer; `published` may grow between syncs. */
function dataSourceOf(published: readonly ShakerOffer[]): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds) {
      return published
        .filter((o) => chainExternalIds.includes(o.chainId))
        .map((o) => ({
          source: "fake",
          externalId: `${o.chainId}-w49`,
          chainExternalId: o.chainId,
          label: "Uge 49",
          ...WEEK_49_WINDOW,
          isNonFood: o.isNonFood,
          offerCount: 1,
          rawSnapshot: {},
        }));
    },
    async fetchOffers(circularExternalId) {
      return published
        .filter((o) => `${o.chainId}-w49` === circularExternalId)
        .map(
          (o): ExternalOffer => ({
            source: "fake",
            externalId: "shaker",
            circularExternalId,
            chainExternalId: o.chainId,
            title: o.title,
            description: o.description,
            totalPrice: 13,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            ...WEEK_49_WINDOW,
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: {},
          }),
        );
    },
  };
}

/** Syncs the Offers one batch at a time, each batch on top of the earlier ones. */
async function syncInOrder(
  db: AppDatabase,
  batches: readonly (readonly ShakerOffer[])[],
): Promise<void> {
  const published: ShakerOffer[] = [];
  const app = createApp({
    db,
    dataSource: dataSourceOf(published),
    clock: () => NOW,
  });
  for (const batch of batches) {
    published.push(...batch);
    const res = await app.request("/api/sync", { method: "POST" });
    expect(res.status).toBe(200);
  }
}

/** The Products each chain's Offer links to. */
function productIdsByChain(db: AppDatabase): Record<string, string[]> {
  const byChain: Record<string, string[]> = {};
  for (const { offerId, productId } of storedOfferProductLinks(db.sqlite!)) {
    (byChain[offerId.split(":")[0]!] ??= []).push(productId);
  }
  return byChain;
}

async function productCategories(db: AppDatabase): Promise<Record<string, string>> {
  const app = createApp({ db, dataSource: dataSourceOf([]), clock: () => NOW });
  const res = await app.request("/api/products");
  const { products } = (await res.json()) as ProductsResponse;
  return Object.fromEntries(products.map((p) => [p.id, p.categoryId]));
}

const SPLIT_LINKS = {
  "365discount": ["prod:cult-shaker", "prod:royal-club"],
  meny: ["prod:cult-shaker", "prod:royal-club"],
  netto: ["prod:rund-bakke", "prod:shaker"],
};

describe("The drink Shaker and a non-food shaker are two Products (#177)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });
  const openDatabase = () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    return db;
  };

  it.each([
    ["the drink first", [[COOP_365, MENY], [NETTO]]],
    ["Netto first", [[NETTO], [COOP_365, MENY]]],
  ])("syncs %s, with Netto's Offer in a Non-food Circular", async (_, batches) => {
    const db = openDatabase();
    await syncInOrder(db, batches);

    expect(productIdsByChain(db)).toEqual(SPLIT_LINKS);
    expect(await productCategories(db)).toEqual({
      "prod:cult-shaker": "oel-vin-og-spiritus",
      "prod:royal-club": "oel-vin-og-spiritus",
      "prod:shaker": "nonfood-og-diverse",
      "prod:rund-bakke": "nonfood-og-diverse",
    });
  });

  it.each([
    ["the drink first", [[COOP_365, MENY], [NETTO_REGULAR]]],
    ["Netto first", [[NETTO_REGULAR], [COOP_365, MENY]]],
  ])("syncs %s, with Netto's Offer in a regular Circular", async (_, batches) => {
    const db = openDatabase();
    await syncInOrder(db, batches);

    expect(productIdsByChain(db)).toEqual(SPLIT_LINKS);
    expect(await productCategories(db)).toMatchObject({
      "prod:cult-shaker": "oel-vin-og-spiritus",
      "prod:shaker": "kolonial-og-konserves",
    });
  });

  it("splits a stored prod:shaker linked to all three Offers in one backfill", async () => {
    const db = openDatabase();
    await syncInOrder(db, [[COOP_365, MENY, NETTO]]);
    // The state production was in: one non-food Product for all three.
    db.sqlite!.exec(`
      UPDATE offer_products SET product_id = 'prod:shaker'
        WHERE product_id = 'prod:cult-shaker';
      DELETE FROM products WHERE id = 'prod:cult-shaker';
    `);
    expect(productIdsByChain(db)).toEqual({
      "365discount": ["prod:royal-club", "prod:shaker"],
      meny: ["prod:royal-club", "prod:shaker"],
      netto: ["prod:rund-bakke", "prod:shaker"],
    });
    const service = new BackfillService({ db, clock: () => NOW });

    await service.run({ dryRun: false });

    expect(productIdsByChain(db)).toEqual(SPLIT_LINKS);
    expect(await productCategories(db)).toMatchObject({
      "prod:cult-shaker": "oel-vin-og-spiritus",
      "prod:shaker": "nonfood-og-diverse",
    });
    const dryRun = await service.run({ dryRun: true });
    expect(dryRun.summary.hasChanges).toBe(false);
  });
});
