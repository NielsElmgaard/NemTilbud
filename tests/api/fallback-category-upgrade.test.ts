import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OffersResponse,
  ProductsResponse,
} from "../../src/shared/types.js";
import { insertOffersWithProduct } from "../helpers/offer-product-links.js";

function createFakeDataSource(
  circularsByChain: Record<string, ExternalCircular[]>,
  offersByCircular: Record<string, ExternalOffer[]>,
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const result: ExternalCircular[] = [];
      for (const chainExternalId of chainExternalIds) {
        result.push(...(circularsByChain[chainExternalId] ?? []));
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

const VALID_WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

function makeCircular(chainExternalId: string): ExternalCircular {
  return {
    source: "fake",
    externalId: `${chainExternalId}-w49`,
    chainExternalId,
    label: `${chainExternalId} Uge 49`,
    ...VALID_WINDOW,
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: { id: `${chainExternalId}-w49` },
  };
}

function makeOffer(
  chainExternalId: string,
  title: string,
  description: string,
): ExternalOffer {
  const externalId = `${chainExternalId}-${title}`;
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description,
    totalPrice: 99,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...VALID_WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

/**
 * Syncs one Offer copy per step, each in its own chain's Circular, so the
 * copies stay separate Offers of one Product and arrive in a known order.
 */
async function syncCopiesInOrder(
  copies: Array<{ chain: string; title: string; description: string }>,
) {
  const db = createDatabase(":memory:");
  const circularsByChain: Record<string, ExternalCircular[]> = {};
  const offersByCircular: Record<string, ExternalOffer[]> = {};
  const app = createApp({
    db,
    dataSource: createFakeDataSource(circularsByChain, offersByCircular),
    clock: () => new Date("2026-11-30T10:00:00.000Z"),
  });
  try {
    for (const copy of copies) {
      const circular = makeCircular(copy.chain);
      circularsByChain[copy.chain] = [circular];
      offersByCircular[circular.externalId] = [
        makeOffer(copy.chain, copy.title, copy.description),
      ];
      const syncRes = await app.request("/api/sync", { method: "POST" });
      expect(syncRes.status).toBe(200);
    }
    const offersRes = await app.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const productsRes = await app.request("/api/products");
    const offersBody = (await offersRes.json()) as OffersResponse;
    const productsBody = (await productsRes.json()) as ProductsResponse;
    const categoryByChain = Object.fromEntries(
      offersBody.groups
        .flatMap((group) => [group.bestOffer, ...group.alternativeOffers])
        .map((offer) => [offer.chainId, offer.categoryId]),
    );
    const backfillDryRun = await new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    }).run({ dryRun: true });
    return {
      categoryByChain,
      products: productsBody.products,
      backfillDryRun,
    };
  } finally {
    db.close();
  }
}

describe("Fallback Category upgrade on sync (#78)", () => {
  it("upgrades a fallback Product when a matching Offer's text names a concrete food Category", async () => {
    const { categoryByChain, products, backfillDryRun } =
      await syncCopiesInOrder([
        {
          chain: "meny",
          title: "ÀN/2",
          description: "Spanien. Mallorca. 75 cl",
        },
        {
          chain: "netto",
          title: "ÀN/2",
          description: "Nyd denne unikke vin fra Mallorca. 75 cl",
        },
        { chain: "lidl", title: "ÀN/2", description: "Mallorca. 75 cl" },
      ]);

    expect(products).toHaveLength(1);
    expect(products[0]?.categoryId).toBe("oel-vin-og-spiritus");
    expect(categoryByChain.meny).toBe("oel-vin-og-spiritus");
    expect(categoryByChain.netto).toBe("oel-vin-og-spiritus");
    expect(categoryByChain.lidl).toBe("oel-vin-og-spiritus");
    // Backfill agrees with what sync did.
    expect(backfillDryRun.summary.hasChanges).toBe(false);
  });

  it("keeps a Product's concrete Category when a matching Offer's text suggests another food Category", async () => {
    const { categoryByChain, products } = await syncCopiesInOrder([
      { chain: "meny", title: "Ugens favorit", description: "Frisk sødmælk" },
      {
        chain: "netto",
        title: "Ugens favorit",
        description: "Spansk rødvin fra Rioja",
      },
    ]);

    expect(products).toHaveLength(1);
    expect(products[0]?.categoryId).toBe("maelk-og-mejeri");
    expect(categoryByChain.netto).toBe("maelk-og-mejeri");
  });
});

/**
 * Seeds the state sync left before #78 (every copy on a fallback Product,
 * one copy per chain), runs one backfill apply, and reads the result back.
 */
async function backfillFallbackProduct(
  title: string,
  copies: Array<{ chain: string; description: string }>,
) {
  const db = createDatabase(":memory:");
  try {
    const syncedAt = "2026-11-29T08:00:00.000Z";
    const productId = `prod:${title}`;
    await db.db.insert(schema.circulars).values(
      copies.map(({ chain }) => ({
        id: `fake:${chain}-w49`,
        chainId: chain,
        source: "fake",
        externalId: `${chain}-w49`,
        label: "Uge 49",
        ...VALID_WINDOW,
        isNonFood: false,
        offerCount: 1,
        rawSnapshot: "{}",
        firstSyncedAt: syncedAt,
        lastSyncedAt: syncedAt,
      })),
    );
    await db.db.insert(schema.products).values({
      id: productId,
      name: title,
      normalizedKey: title,
      brand: null,
      categoryId: "kolonial-og-konserves",
      createdAt: syncedAt,
      updatedAt: syncedAt,
    });
    await insertOffersWithProduct(db.db, 
      copies.map(({ chain, description }) => ({
        id: `${chain}:fake:${chain}-w49:${title}`,
        chainId: chain,
        circularId: `fake:${chain}-w49`,
        source: "fake",
        externalId: title,
        title,
        description,
        totalPrice: 99,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        ...VALID_WINDOW,
        circularPage: 1,
        isNonFood: false,
        productId,
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: null,
        unitPriceMax: null,
        standardUnit: null,
        minBuyQuantity: 1,
        packSizeDisplay: null,
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: syncedAt,
        lastSyncedAt: syncedAt,
      })),
    );

    const service = new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    await service.run({ dryRun: false });

    const app = createApp({
      db,
      dataSource: createFakeDataSource({}, {}),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    const productsBody = (await (
      await app.request("/api/products")
    ).json()) as ProductsResponse;
    const offersBody = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const offerCategoryByChain = Object.fromEntries(
      offersBody.groups
        .flatMap((group) => [group.bestOffer, ...group.alternativeOffers])
        .map((offer) => [offer.chainId, offer.categoryId]),
    );
    const secondDryRun = await service.run({ dryRun: true });
    return {
      productCategories: productsBody.products.map((p) => p.categoryId),
      offerCategoryByChain,
      secondDryRunHasChanges: secondDryRun.summary.hasChanges,
    };
  } finally {
    db.close();
  }
}

describe("Fallback Category upgrade on backfill (#78)", () => {
  it("gives a Product with one fallback copy and one concrete copy the concrete Category in one apply", async () => {
    const result = await backfillFallbackProduct("ÀN/2", [
      { chain: "meny", description: "Spanien. Mallorca. 75 cl" },
      {
        chain: "netto",
        description: "Nyd denne unikke vin fra Mallorca. 75 cl",
      },
    ]);

    expect(result.productCategories).toEqual(["oel-vin-og-spiritus"]);
    expect(result.offerCategoryByChain).toEqual({
      meny: "oel-vin-og-spiritus",
      netto: "oel-vin-og-spiritus",
    });
    expect(result.secondDryRunHasChanges).toBe(false);
  });

  it("keeps the fallback Category when the only other copy's text is non-food and no Non-food Circular lists it", async () => {
    const result = await backfillFallbackProduct("Hyggesæt", [
      { chain: "meny", description: "Pakke med 3" },
      { chain: "netto", description: "Duftende stearinlys" },
    ]);

    expect(result.productCategories).toEqual(["kolonial-og-konserves"]);
    expect(result.offerCategoryByChain).toEqual({
      meny: "kolonial-og-konserves",
      netto: "nonfood-og-diverse",
    });
    expect(result.secondDryRunHasChanges).toBe(false);
  });
});
