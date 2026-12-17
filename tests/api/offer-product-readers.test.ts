import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
import {
  clusterOverlappingOffers,
  type OfferClusterCandidate,
} from "../../src/server/ingestion/offer-deduplication.js";
import {
  insertOffer,
  insertProduct,
  type SeedOffer,
} from "../helpers/offer-product-seed.js";
import { WatchEvaluator } from "../../src/server/watches/watch-evaluator.js";
import { deduplicateSameChainOffers } from "../../src/shared/offer-deduplication.js";
import type {
  OffersResponse,
  ProductPriceHistoryResponse,
  OptimizeTripPlanResponse,
  ProductsResponse,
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
    await createWatch({ name: "Fanta-brand", targetType: "brand", targetQuery: "Fanta" });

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
      "Fanta-brand → netto-cola-eller-fanta",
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

describe("The API uses an Offer's Product set (#104)", () => {
  it("returns an Offer's linked Products in place of a single productId", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    const offer = await getOffer(app, "netto-cola-eller-fanta");

    expect(offer.products).toEqual([
      expect.objectContaining({ id: "cola", name: "Cola", brand: "Coca-Cola" }),
      expect.objectContaining({
        id: "fanta",
        name: "Appelsinvand",
        brand: "Fanta",
      }),
    ]);
    expect(offer).not.toHaveProperty("productId");
    expect(offer).not.toHaveProperty("productName");
  });

  async function addOfferToShoppingList(
    app: ReturnType<typeof createApp>,
    offerId: string,
  ): Promise<ShoppingListEntryDto> {
    const res = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: offerId }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as ShoppingListEntryDto;
  }

  it("links a Shopping List entry for a single-Product Offer to that Product", async () => {
    const { app } = setUp([
      { id: "netto-cola", chainId: "netto", productIds: ["cola"], unitPrice: 10, ...CURRENT_WEEK },
    ]);

    const entry = await addOfferToShoppingList(app, "netto-cola");

    expect(entry).toMatchObject({
      productId: "cola",
      productName: "Cola",
      brand: "Coca-Cola",
    });
  });

  it("links a Shopping List entry added from an Alternative Offer to the Offer only", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    const entry = await addOfferToShoppingList(app, "netto-cola-eller-fanta");

    expect(entry).toMatchObject({
      selectedOfferId: "netto-cola-eller-fanta",
      productId: null,
      categoryId: "drikkevarer",
    });
  });

  async function postAliasRule(
    app: ReturnType<typeof createApp>,
    path: "merge-products" | "reassign",
    body: Record<string, string>,
  ): Promise<void> {
    const res = await app.request(`/api/alias-rules/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(201);
  }

  async function productIdsOf(
    app: ReturnType<typeof createApp>,
    offerId: string,
  ): Promise<string[]> {
    return (await getOffer(app, offerId)).products.map((p) => p.id);
  }

  it("moves an Offer linked to a merged Product to the target, keeping an Alternative Offer's other Products", async () => {
    const { app, db } = setUp([
      { id: "netto-cola", chainId: "netto", productIds: ["cola"], unitPrice: 10, ...CURRENT_WEEK },
      ALTERNATIVE_OFFER,
    ]);
    insertProduct(db.sqlite!, { id: "coca-cola", name: "Coca-Cola", brand: "Coca-Cola" });

    await postAliasRule(app, "merge-products", {
      sourceProductId: "cola",
      targetProductId: "coca-cola",
    });

    expect(await productIdsOf(app, "netto-cola")).toEqual(["coca-cola"]);
    expect(await productIdsOf(app, "netto-cola-eller-fanta")).toEqual([
      "coca-cola",
      "fanta",
    ]);
  });

  it("leaves an Alternative Offer's Category and card-added Shopping List entry alone when one of its Products is merged", async () => {
    const { app, db } = setUp([ALTERNATIVE_OFFER]);
    db.sqlite!
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES ('coca-cola', 'Coca-Cola', 'coca-cola', 'Coca-Cola', 'kolonial-og-konserves',
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    const entry = await addOfferToShoppingList(app, ALTERNATIVE_OFFER.id);

    await postAliasRule(app, "merge-products", {
      sourceProductId: "cola",
      targetProductId: "coca-cola",
    });

    const offer = await getOffer(app, ALTERNATIVE_OFFER.id);
    expect(offer.categoryId).toBe("drikkevarer");
    const list = (await (
      await app.request("/api/shopping-list")
    ).json()) as { entries: ShoppingListEntryDto[] };
    expect(list.entries.find((e) => e.id === entry.id)).toMatchObject({
      productId: null,
      categoryId: "drikkevarer",
    });
  });

  it("reassigns a single-Product Offer to another Product and removes the Product it leaves without Offers", async () => {
    const { app } = setUp([
      { id: "netto-cola", chainId: "netto", title: "Cola light", productIds: ["cola"], unitPrice: 10, ...CURRENT_WEEK },
    ]);

    await postAliasRule(app, "reassign", {
      offerId: "netto-cola",
      targetProductId: "fanta",
    });

    expect(await productIdsOf(app, "netto-cola")).toEqual(["fanta"]);
    const productsRes = await app.request("/api/products");
    const productIds = ((await productsRes.json()) as ProductsResponse).products.map((p) => p.id);
    expect(productIds).not.toContain("cola");
  });

  it("moves the Offers of a single Product to another Category", async () => {
    const { app } = setUp([
      { id: "netto-cola", chainId: "netto", productIds: ["cola"], unitPrice: 10, ...CURRENT_WEEK },
    ]);

    await postAliasRule(app, "reassign", {
      productId: "cola",
      targetCategoryId: "kolonial-og-konserves",
    });

    expect((await getOffer(app, "netto-cola")).categoryId).toBe(
      "kolonial-og-konserves",
    );
  });

  it("moves an Offer to another Category and its Product with it when the Product has no other Offers", async () => {
    const { app } = setUp([
      { id: "netto-cola", chainId: "netto", title: "Cola light", productIds: ["cola"], unitPrice: 10, ...CURRENT_WEEK },
    ]);

    await postAliasRule(app, "reassign", {
      offerId: "netto-cola",
      targetCategoryId: "kolonial-og-konserves",
    });

    const productsRes = await app.request("/api/products");
    const cola = ((await productsRes.json()) as ProductsResponse).products.find(
      (p) => p.id === "cola",
    );
    expect(cola?.categoryId).toBe("kolonial-og-konserves");
  });

  it("lets the backfill take an Offer's current Product from its link, not offers.product_id", async () => {
    const { db } = setUp([
      { id: "netto-cola", chainId: "netto", title: "Coca-Cola 1,5 l", productIds: [], unitPrice: 10, ...CURRENT_WEEK },
    ]);
    const backfill = new BackfillService({ db, clock: () => NOW });
    await backfill.run({ dryRun: false });
    db.sqlite!.exec("UPDATE offers SET product_id = NULL");

    const report = await backfill.run({ dryRun: true });

    expect(report.summary.productReassignmentsCount).toBe(0);
  });

  it("names the watched Product on a Watch Match for an Alternative Offer", async () => {
    const { db, app } = setUp([ALTERNATIVE_OFFER]);
    const res = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Fanta",
        targetType: "product",
        targetProductId: "fanta",
        conditionType: "any",
        chainIds: ["netto"],
      }),
    });
    expect(res.status).toBe(201);
    await new WatchEvaluator({ db, clock: () => NOW }).evaluateOffers([
      ALTERNATIVE_OFFER.id,
    ]);

    const { matches } = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;

    expect(matches.map((m) => m.offer)).toEqual([
      expect.objectContaining({
        productId: "fanta",
        productName: "Appelsinvand",
      }),
    ]);
  });
});

describe("Alternative Offer detail and Shopping List entries (#106)", () => {
  /** Cola has been 8 kr./l and Fanta 20 kr./l in each of the last 3 months. */
  const PAST_COLA_AND_FANTA: SeedOffer[] = [1, 2, 3].flatMap((monthsAgo) => [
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

  it("gives each of an Alternative Offer's Products its own Price Verdict", async () => {
    const { app } = setUp([...PAST_COLA_AND_FANTA, ALTERNATIVE_OFFER]);

    const offer = await getOffer(app, ALTERNATIVE_OFFER.id);

    expect(
      offer.products.map((p) => [p.id, p.priceVerdict?.status]),
    ).toEqual([
      ["cola", "high"],
      ["fanta", "great"],
    ]);
  });

  async function postOfferEntry(
    app: ReturnType<typeof createApp>,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", ...body }),
    });
  }

  it("links an entry added from one Product's section of an Alternative Offer to that Product", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    const res = await postOfferEntry(app, {
      selectedOfferId: ALTERNATIVE_OFFER.id,
      productId: "fanta",
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      selectedOfferId: ALTERNATIVE_OFFER.id,
      productId: "fanta",
      productName: "Appelsinvand",
      brand: "Fanta",
      categoryId: "drikkevarer",
    });
  });

  it("keeps entries for different Products of one Alternative Offer, and the card's, apart", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    for (const productId of ["cola", "fanta", undefined, "fanta"]) {
      await postOfferEntry(app, { selectedOfferId: ALTERNATIVE_OFFER.id, productId });
    }

    const list = (await (await app.request("/api/shopping-list")).json()) as {
      entries: ShoppingListEntryDto[];
    };
    expect(
      list.entries.map((e) => [e.productId, e.quantity]),
    ).toEqual([
      ["cola", 1],
      ["fanta", 2],
      [null, 1],
    ]);
  });

  it("refuses a Product the Offer does not link to", async () => {
    const { app } = setUp([ALTERNATIVE_OFFER]);

    const res = await postOfferEntry(app, {
      selectedOfferId: ALTERNATIVE_OFFER.id,
      productId: "pepsi",
    });

    expect(res.status).toBe(400);
  });

  async function planFor(
    app: ReturnType<typeof createApp>,
    eligibleChainIds: string[],
  ): Promise<OptimizeTripPlanResponse> {
    return (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds,
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
  }

  function assignedOfferIds(plan: OptimizeTripPlanResponse): string[] {
    return (plan.recommendedPlan?.chainGroups ?? []).flatMap((group) =>
      group.entries.map((entry) => entry.assignedOffer.offerId),
    );
  }

  it("covers a card-added entry at another Chain through its Category", async () => {
    const { app } = setUp([
      ALTERNATIVE_OFFER,
      {
        id: "rema-dyr-sodavand",
        chainId: "rema-1000",
        productIds: [],
        unitPrice: 14,
        ...CURRENT_WEEK,
      },
      {
        id: "rema-billig-kaffe",
        chainId: "rema-1000",
        productIds: [],
        unitPrice: 2,
        categoryId: "kaffe-og-te",
        ...CURRENT_WEEK,
      },
    ]);
    await postOfferEntry(app, { selectedOfferId: ALTERNATIVE_OFFER.id });

    expect(assignedOfferIds(await planFor(app, ["rema-1000"]))).toEqual([
      "rema-dyr-sodavand",
    ]);
  });

  it("keeps a card-added entry on its own Offer at that Offer's Chain", async () => {
    const { app } = setUp([
      ALTERNATIVE_OFFER,
      {
        id: "netto-billigt-vand",
        chainId: "netto",
        productIds: [],
        unitPrice: 2,
        ...CURRENT_WEEK,
      },
    ]);
    await postOfferEntry(app, { selectedOfferId: ALTERNATIVE_OFFER.id });

    expect(assignedOfferIds(await planFor(app, ["netto"]))).toEqual([
      ALTERNATIVE_OFFER.id,
    ]);
  });

  it("does not cover an entry for an unmatched Offer through its Category", async () => {
    const { app } = setUp([
      {
        id: "netto-ukendt-sodavand",
        chainId: "netto",
        productIds: [],
        unitPrice: 10,
        ...CURRENT_WEEK,
      },
      {
        id: "rema-sodavand",
        chainId: "rema-1000",
        productIds: [],
        unitPrice: 10,
        ...CURRENT_WEEK,
      },
    ]);
    await postOfferEntry(app, { selectedOfferId: "netto-ukendt-sodavand" });

    expect(assignedOfferIds(await planFor(app, ["rema-1000"]))).toEqual([]);
  });
});
