import type Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
import {
  clusterOverlappingOffers,
  type OfferClusterCandidate,
} from "../../src/server/ingestion/offer-deduplication.js";
import { WatchEvaluator } from "../../src/server/watches/watch-evaluator.js";
import { deduplicateSameChainOffers } from "../../src/shared/offer-deduplication.js";
import type {
  OffersResponse,
  ProductPriceHistoryResponse,
  OptimizeTripPlanResponse,
  ShoppingListEntryDto,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

/**
 * Server readers take an Offer's Products from `offer_products` as a set
 * (#103, ADR-0010). Offers here are seeded with `offers.product_id` NULL
 * unless a test needs it, so a reader that still reads the column sees no
 * Product at all.
 */

const NOW = new Date("2026-12-02T12:00:00.000Z");

const emptyDataSource: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

function insertProduct(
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

interface SeedOffer {
  id: string;
  chainId: string;
  productIds: string[];
  unitPrice: number;
  validFrom: string;
  validTo: string;
  title?: string;
  totalPrice?: number;
  packSizeDisplay?: string;
  /** What `offers.product_id` still says; the Product set is the truth. */
  legacyProductId?: string;
}

function insertOffer(sqlite: Database.Database, offer: SeedOffer): void {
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
       VALUES (?, ?, ?, 'fake', ?, ?, ?, ?, ?, ?, 'drikkevarer', ?, 'l', ?, '{}', ?, ?)`,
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

const CURRENT_WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
};
const NEXT_WEEK = {
  validFrom: "2026-12-07T00:00:00.000Z",
  validTo: "2026-12-13T23:59:59.000Z",
};

function pastWeek(monthsAgo: number): { validFrom: string; validTo: string } {
  const month = String(12 - monthsAgo).padStart(2, "0");
  return {
    validFrom: `2026-${month}-01T00:00:00.000Z`,
    validTo: `2026-${month}-07T23:59:59.000Z`,
  };
}

function setUp(offersToSeed: SeedOffer[]) {
  const db = createDatabase(":memory:");
  const sqlite = db.sqlite!;
  insertProduct(sqlite, { id: "cola", name: "Cola", brand: "Coca-Cola" });
  insertProduct(sqlite, { id: "fanta", name: "Appelsinvand", brand: "Fanta" });
  for (const offer of offersToSeed) {
    insertOffer(sqlite, offer);
  }
  const app = createApp({ db, dataSource: emptyDataSource, clock: () => NOW });
  return { db, app };
}

/** An Alternative Offer: "Coca-Cola eller Fanta" at 10 kr./l this week. */
const ALTERNATIVE_OFFER: SeedOffer = {
  id: "netto-cola-eller-fanta",
  chainId: "netto",
  productIds: ["cola", "fanta"],
  unitPrice: 10,
  ...CURRENT_WEEK,
};

async function getHistory(
  app: ReturnType<typeof createApp>,
  productId: string,
): Promise<ProductPriceHistoryResponse> {
  const res = await app.request(`/api/products/${productId}/history`);
  expect(res.status).toBe(200);
  return (await res.json()) as ProductPriceHistoryResponse;
}

async function getOffer(
  app: ReturnType<typeof createApp>,
  offerId: string,
  window: "current" | "upcoming" = "current",
) {
  const body = (await (
    await app.request(`/api/offers?window=${window}`)
  ).json()) as OffersResponse;
  const offer = body.groups
    .flatMap((group) => [group.bestOffer, ...group.alternativeOffers])
    .find((o) => o.id === offerId);
  expect(offer).toBeDefined();
  return offer!;
}

describe("Server readers use an Offer's Product set (#103)", () => {
  it("puts an Offer linked to two Products in both Products' price history", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    const colaHistory = await getHistory(app, "cola");
    const fantaHistory = await getHistory(app, "fanta");

    expect(colaHistory.points.map((p) => p.offerId)).toEqual([
      "netto-cola-eller-fanta",
    ]);
    expect(fantaHistory.points.map((p) => p.offerId)).toEqual([
      "netto-cola-eller-fanta",
    ]);
  });

  it("gives an Offer the best Price Verdict among its Products", async () => {
    // Cola has been cheaper (8 kr./l), so 10 kr./l is high for Cola; Fanta
    // has been dearer (20 kr./l), so 10 kr./l is great for Fanta.
    const history = [1, 2, 3].flatMap((monthsAgo) => [
      {
        id: `netto-cola-${monthsAgo}`,
        chainId: "netto",
        productIds: ["cola"],
        unitPrice: 8,
        ...pastWeek(monthsAgo),
      },
      {
        id: `netto-fanta-${monthsAgo}`,
        chainId: "netto",
        productIds: ["fanta"],
        unitPrice: 20,
        ...pastWeek(monthsAgo),
      },
    ]);
    const { app } = setUp([...history, ALTERNATIVE_OFFER]);

    const offer = await getOffer(app, ALTERNATIVE_OFFER.id);

    expect(offer.priceVerdict).toMatchObject({
      status: "great",
      medianUnitPrice: 20,
      deltaPercent: -50,
    });
  });

  it("warns an Alternative Offer of an upcoming Offer for either of its Products", async () => {
    const { app } = setUp([
      ALTERNATIVE_OFFER,
      {
        id: "rema-fanta-next-week",
        chainId: "rema-1000",
        productIds: ["fanta"],
        unitPrice: 7,
        ...NEXT_WEEK,
      },
    ]);

    const offer = await getOffer(app, ALTERNATIVE_OFFER.id);

    expect(offer.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingOfferId: "rema-fanta-next-week",
      upcomingProductId: "fanta",
      upcomingProductName: "Appelsinvand",
    });
  });

  it("warns each single-Product Offer of an upcoming Alternative Offer that includes its Product", async () => {
    const { app } = setUp([
      {
        id: "rema-cola",
        chainId: "rema-1000",
        productIds: ["cola"],
        unitPrice: 12,
        ...CURRENT_WEEK,
      },
      {
        id: "rema-fanta",
        chainId: "rema-1000",
        productIds: ["fanta"],
        unitPrice: 12,
        ...CURRENT_WEEK,
      },
      {
        id: "netto-cola-eller-fanta-next-week",
        chainId: "netto",
        productIds: ["cola", "fanta"],
        unitPrice: 7,
        ...NEXT_WEEK,
      },
    ]);

    const cola = await getOffer(app, "rema-cola");
    const fanta = await getOffer(app, "rema-fanta");

    expect(cola.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingOfferId: "netto-cola-eller-fanta-next-week",
      upcomingProductId: "cola",
    });
    expect(fanta.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingOfferId: "netto-cola-eller-fanta-next-week",
      upcomingProductId: "fanta",
    });
  });

  it("matches a Product Watch on either Product and a Brand Watch on either Product's Brand", async () => {
    const { db, app } = setUp([ALTERNATIVE_OFFER]);
    const createWatch = async (watch: Record<string, unknown>) => {
      const res = await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          conditionType: "any",
          chainIds: ["netto"],
          ...watch,
        }),
      });
      expect(res.status).toBe(201);
    };
    await createWatch({ name: "Cola", targetType: "product", targetProductId: "cola" });
    await createWatch({ name: "Fanta", targetType: "product", targetProductId: "fanta" });
    await createWatch({ name: "Coca-Cola", targetType: "brand", targetQuery: "Coca-Cola" });
    await createWatch({ name: "Fanta-mærke", targetType: "brand", targetQuery: "Fanta" });

    // Sync evaluates the Offers it stores; evaluate the seeded Offer the same way.
    await new WatchEvaluator({ db, clock: () => NOW }).evaluateOffers([
      ALTERNATIVE_OFFER.id,
    ]);

    const { matches } = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(
      matches.map((m) => `${m.watchName} → ${m.offerId}`).sort(),
    ).toEqual([
      "Coca-Cola → netto-cola-eller-fanta",
      "Cola → netto-cola-eller-fanta",
      "Fanta → netto-cola-eller-fanta",
      "Fanta-mærke → netto-cola-eller-fanta",
    ]);
  });

  it("finds a Shopping List entry's Product in an Alternative Offer at another Chain", async () => {
    const { app } = setUp([
      {
        id: "rema-fanta",
        chainId: "rema-1000",
        productIds: ["fanta"],
        legacyProductId: "fanta",
        unitPrice: 12,
        ...CURRENT_WEEK,
      },
      { ...ALTERNATIVE_OFFER, legacyProductId: "cola" },
    ]);
    const entry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: "rema-fanta",
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    expect(entry.productId).toBe("fanta");

    const plan = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["netto"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;

    expect(plan.recommendedPlan?.chainGroups).toEqual([
      expect.objectContaining({
        chainId: "netto",
        entries: [
          expect.objectContaining({
            shoppingListEntryId: entry.id,
            assignedOffer: expect.objectContaining({
              offerId: ALTERNATIVE_OFFER.id,
            }),
          }),
        ],
      }),
    ]);
  });
});

describe("Offer deduplication compares Product sets (#103, ADR-0008)", () => {
  function listing(id: string, productIds: string[]): OfferClusterCandidate {
    return {
      id,
      chainId: "netto",
      circularId: `fake:${id}`,
      source: "fake",
      externalId: id,
      title: "Sodavand",
      description: null,
      totalPrice: 15,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: CURRENT_WEEK.validFrom,
      validTo: CURRENT_WEEK.validTo,
      publishedAt: null,
      circularPage: null,
      isNonFood: false,
      listedInNonFoodCircular: false,
      productIds,
      categoryId: "drikkevarer",
      brand: null,
      unitPriceMin: 10,
      unitPriceMax: null,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "1,5 l",
      nonMemberPrice: null,
      memberRequirementLabel: null,
      memberMinBasketSpend: null,
      memberPriceUnparsed: false,
      rawQuantityJson: null,
      rawSnapshot: "{}",
    };
  }

  const clusterIds = (clusters: Array<Array<{ id: string }>>) =>
    clusters.map((cluster) => cluster.map((o) => o.id).sort()).sort();

  it("merges overlapping listings at ingestion only when their Product sets are equal", () => {
    expect(
      clusterIds(
        clusterOverlappingOffers([
          listing("weekly", ["cola", "fanta"]),
          listing("weekend", ["fanta", "cola"]),
          listing("cola-only", ["cola"]),
        ]),
      ),
    ).toEqual([["cola-only"], ["weekend", "weekly"]]);
  });

  it("collapses overlapping listings at read time only when their Product sets are equal", () => {
    const productIdsById: Record<string, string[]> = {
      weekly: ["cola", "fanta"],
      weekend: ["fanta", "cola"],
      "cola-only": ["cola"],
    };
    const clusters = deduplicateSameChainOffers(
      Object.keys(productIdsById).map((id) => listing(id, [])),
      (offer) => productIdsById[offer.id]!,
    );

    expect(
      clusterIds(
        clusters.map((c) => [
          c.representative,
          ...c.mergedIds.map((id) => ({ id })),
        ]),
      ),
    ).toEqual([["cola-only"], ["weekend", "weekly"]]);
  });
});
