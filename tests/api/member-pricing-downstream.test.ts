import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferDto,
  OffersResponse,
  OptimizeTripPlanResponse,
  ShoppingListEntryDto,
  ShoppingListResponse,
  WatchDto,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

const NOW = new Date("2026-11-30T10:00:00.000Z");

const CURRENT_WEEK = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T11:00:00.000Z",
};

const NEXT_WEEK = {
  validFrom: "2026-12-05T23:00:00.000Z",
  validTo: "2026-12-12T22:59:59.000Z",
  publishedAt: "2026-11-30T08:00:00.000Z",
};

const PIECE_QUANTITY = {
  unitSymbol: "pcs",
  siUnitSymbol: null,
  siFactor: null,
  sizeFrom: 1,
  sizeTo: 1,
  piecesFrom: 1,
  piecesTo: 1,
  piecesMin: null,
  piecesMax: null,
};

function circular(
  externalId: string,
  chainExternalId: string,
  window: typeof CURRENT_WEEK,
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label: externalId,
    ...window,
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: { id: externalId },
  };
}

function cucumber(
  externalId: string,
  circularExternalId: string,
  chainExternalId: string,
  window: typeof CURRENT_WEEK,
  totalPrice: number,
  description: string,
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId,
    chainExternalId,
    title: "Agurk",
    description,
    totalPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...window,
    circularPage: 1,
    rawQuantity: PIECE_QUANTITY,
    rawSnapshot: { id: externalId },
  };
}

/**
 * REMA sells cucumbers at 7 kr. this week. Lidl's upstream price is 8 kr. but
 * 6 kr. with Lidl Plus. Next week Netto's upstream price is 6 kr. but 5 kr.
 * with Netto+. Only the primary (lowest) prices make Lidl the cheapest current
 * Offer and Netto's upcoming Offer strictly cheaper than Lidl's.
 */
function createDataSource(): CircularDataSource {
  const circularsByChain: Record<string, ExternalCircular[]> = {
    "rema-1000": [circular("rema-w49", "rema-1000", CURRENT_WEEK)],
    lidl: [circular("lidl-w49", "lidl", CURRENT_WEEK)],
    netto: [circular("netto-w50", "netto", NEXT_WEEK)],
  };
  const offersByCircular: Record<string, ExternalOffer[]> = {
    "rema-w49": [
      cucumber("rema-agurk", "rema-w49", "rema-1000", CURRENT_WEEK, 7, "Pr. stk. 7,00"),
    ],
    "lidl-w49": [
      cucumber(
        "lidl-agurk",
        "lidl-w49",
        "lidl",
        CURRENT_WEEK,
        8,
        "Klasse 1. Pr. stk. 8,00 8.- Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
      ),
    ],
    "netto-w50": [
      cucumber(
        "netto-agurk",
        "netto-w50",
        "netto",
        NEXT_WEEK,
        6,
        "Klasse 1. + PRIS 5:- Gælder kun med Netto+ appen",
      ),
    ],
  };
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
    },
    async fetchOffers(circularExternalId: string) {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

async function json<T>(res: Response | Promise<Response>): Promise<T> {
  const response = await res;
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as T;
}

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function setUp() {
  const db = createDatabase(":memory:");
  const app = createApp({ db, dataSource: createDataSource(), clock: () => NOW });

  const watch = await json<WatchDto>(
    app.request(
      "/api/watches",
      post({
        name: "Billig agurk",
        targetType: "keyword",
        targetQuery: "agurk",
        conditionType: "max_total_price",
        thresholdValue: 6.5,
      }),
    ),
  );
  const unitWatch = await json<WatchDto>(
    app.request(
      "/api/watches",
      post({
        name: "Agurk pr. stk.",
        targetType: "keyword",
        targetQuery: "agurk",
        conditionType: "max_unit_price",
        thresholdValue: 6.5,
        thresholdUnit: "stk",
      }),
    ),
  );

  await json(app.request("/api/sync", { method: "POST" }));

  const offers = await json<OffersResponse>(
    app.request("/api/offers?window=current"),
  );
  const allOffers = offers.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
  const byExtId = new Map<string, OfferDto>(allOffers.map((o) => [o.externalId, o]));

  return { db, app, offers, byExtId, watch, unitWatch };
}

describe("Ticket #72 Member Requirement downstream (HTTP API + SQLite seam)", () => {
  it("Shopping List entries backed by a member Offer expose the primary price and the Member Requirement, including any minimum spend", async () => {
    const { db, app, byExtId } = await setUp();
    try {
      const lidl = byExtId.get("lidl-agurk")!;
      const rema = byExtId.get("rema-agurk")!;

      // Minimum-spend coupon metadata seeded directly so this test does not
      // depend on the description parser.
      db.sqlite
        .prepare("UPDATE offers SET member_min_basket_spend = 200 WHERE id = ?")
        .run(lidl.id);

      await json(
        app.request(
          "/api/shopping-list",
          post({ kind: "offer", selectedOfferId: lidl.id, quantity: 2 }),
        ),
      );
      await json(
        app.request(
          "/api/shopping-list",
          post({ kind: "offer", selectedOfferId: rema.id, quantity: 1 }),
        ),
      );

      const list = await json<ShoppingListResponse>(app.request("/api/shopping-list"));
      const lidlEntry = list.entries.find((e) => e.selectedOfferId === lidl.id)!;
      const remaEntry = list.entries.find((e) => e.selectedOfferId === rema.id)!;

      expect(lidlEntry.selectedOffer).toMatchObject({
        totalPrice: 6,
        unitPriceMin: 6,
        nonMemberPrice: 8,
        memberRequirement: {
          label: "Lidl Plus",
          minBasketSpend: 200,
          memberPriceUnparsed: false,
        },
      });
      expect(remaEntry.selectedOffer).toMatchObject({
        totalPrice: 7,
        nonMemberPrice: null,
        memberRequirement: null,
      });
    } finally {
      db.close();
    }
  });

  it("Trip Plan optimization uses the primary price and marks assigned entries with the Member Requirement", async () => {
    const { db, app, byExtId } = await setUp();
    try {
      const rema = byExtId.get("rema-agurk")!;
      await json<ShoppingListEntryDto>(
        app.request(
          "/api/shopping-list",
          post({ kind: "offer", selectedOfferId: rema.id, quantity: 2 }),
        ),
      );

      const plan = await json<OptimizeTripPlanResponse>(
        app.request(
          "/api/trip-plan/optimize",
          post({
            eligibleChainIds: ["rema-1000", "lidl"],
            maxChains: 1,
            priorityMode: "max_coverage_then_lowest_total",
          }),
        ),
      );

      const rec = plan.recommendedPlan!;
      expect(rec.chainIds).toEqual(["lidl"]);
      expect(rec.grandTotal).toBe(12);
      expect(rec.savingsVsSelected).toBe(2);
      const entry = rec.chainGroups[0]!.entries[0]!;
      expect(entry.assignedOffer).toMatchObject({
        chainId: "lidl",
        totalPrice: 6,
        nonMemberPrice: 8,
        memberRequirement: { label: "Lidl Plus", minBasketSpend: null },
      });

      const remaOnly = await json<OptimizeTripPlanResponse>(
        app.request(
          "/api/trip-plan/optimize",
          post({ eligibleChainIds: ["rema-1000"], maxChains: 1 }),
        ),
      );
      expect(
        remaOnly.recommendedPlan!.chainGroups[0]!.entries[0]!.assignedOffer,
      ).toMatchObject({ chainId: "rema-1000", memberRequirement: null });
    } finally {
      db.close();
    }
  });

  it("Watches match max total price and max Unit Price against the primary price, and Watch Match rows carry the Member Requirement", async () => {
    const { db, app, watch, unitWatch } = await setUp();
    try {
      const matches = await json<WatchMatchesResponse>(app.request("/api/watch-matches"));
      const summary = matches.matches
        .map((m) => `${m.watchId}:${m.offer.chainId}`)
        .sort();
      expect(summary).toEqual(
        [
          `${watch.id}:lidl`,
          `${watch.id}:netto`,
          `${unitWatch.id}:lidl`,
          `${unitWatch.id}:netto`,
        ].sort(),
      );

      const lidlMatch = matches.matches.find((m) => m.offer.chainId === "lidl")!;
      expect(lidlMatch.offer).toMatchObject({
        totalPrice: 6,
        nonMemberPrice: 8,
        memberRequirement: { label: "Lidl Plus" },
      });
      const nettoMatch = matches.matches.find((m) => m.offer.chainId === "netto")!;
      expect(nettoMatch.offer).toMatchObject({
        totalPrice: 5,
        nonMemberPrice: 6,
        memberRequirement: { label: "Netto+" },
      });
    } finally {
      db.close();
    }
  });

  it("Next-Week Warning and historical Unit Price tracking compare primary prices", async () => {
    const { db, app, offers } = await setUp();
    try {
      expect(offers.groups).toHaveLength(1);
      const group = offers.groups[0]!;
      expect(group.bestOffer).toMatchObject({ chainId: "lidl", totalPrice: 6 });
      // Netto's upstream 6 kr. would not be strictly cheaper than Lidl's 6 kr.;
      // its Netto+ price of 5 kr. is.
      expect(group.nextWeekWarning).toMatchObject({
        kind: "product",
        upcomingChainId: "netto",
        upcomingTotalPrice: 5,
        upcomingUnitPriceMin: 5,
      });

      const history = await json<{
        points: Array<{ chainId: string; unitPrice: number }>;
      }>(app.request(`/api/products/${group.productId}/history`));
      const unitPriceByChain = Object.fromEntries(
        history.points.map((p) => [p.chainId, p.unitPrice]),
      );
      expect(unitPriceByChain).toMatchObject({ "rema-1000": 7, lidl: 6 });
    } finally {
      db.close();
    }
  });

  it("Price Verdict uses the primary price of minimum-spend coupon Offers", async () => {
    const { db, app, byExtId } = await setUp();
    try {
      const lidl = byExtId.get("lidl-agurk")!;
      db.sqlite
        .prepare("UPDATE offers SET member_min_basket_spend = 200 WHERE id = ?")
        .run(lidl.id);

      const offers = await json<OffersResponse>(app.request("/api/offers?window=current"));
      const group = offers.groups[0]!;
      expect(group.bestOffer).toMatchObject({
        totalPrice: 6,
        memberRequirement: { minBasketSpend: 200 },
      });
      // Without the Lidl Plus price, REMA's 7 kr./stk. would be the current price.
      expect(group.priceVerdict).toMatchObject({
        standardUnit: "stk",
        currentUnitPrice: 6,
      });
    } finally {
      db.close();
    }
  });
});
