import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { AppDatabase } from "../../src/server/db/database.js";
import type {
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OfferVariant } from "../../src/server/ingestion/offer-variant-source.js";
import type {
  NextWeekWarningDto,
  OfferDto,
  OffersResponse,
  ShoppingListEntryDto,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

const NOW = new Date("2026-12-02T12:00:00.000Z");
const WEEKS = {
  current: {
    validFrom: "2026-11-30T00:00:00.000Z",
    validTo: "2026-12-06T23:59:59.000Z",
    publishedAt: "2026-11-25T10:00:00.000Z",
  },
  next: {
    validFrom: "2026-12-07T00:00:00.000Z",
    validTo: "2026-12-13T23:59:59.000Z",
    publishedAt: "2026-12-01T10:00:00.000Z",
  },
} as const;
type Week = keyof typeof WEEKS;

const CREAM_TITLE = "Karolines Køkken piskefløde 36%";
const MILK_TITLE = "Arla sødmælk 3.5%";
const EITHER_TITLE = `${CREAM_TITLE} eller ${MILK_TITLE}`;
/** In {@link either}: piskefløde in 0,5 l and sødmælk in 1 l. */
const VARIANTS: OfferVariant[] = [
  { name: "PISKEFLØDE 36%", size: 0.5, unit: "liter" },
  { name: "SØDMÆLK 3,5%", size: 1, unit: "liter" },
];

interface TestOffer {
  offer: ExternalOffer;
  variants: OfferVariant[];
}

function litres(
  week: Week,
  externalId: string,
  title: string,
  totalPrice: number,
  sizeFrom: number,
  sizeTo = sizeFrom,
  variants: OfferVariant[] = [],
): TestOffer {
  return {
    offer: {
      source: "fake",
      externalId,
      circularExternalId: week,
      chainExternalId: "rema-1000",
      title,
      description: null,
      totalPrice,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      ...WEEKS[week],
      circularPage: 1,
      rawQuantity: {
        unitSymbol: "l",
        siUnitSymbol: "l",
        siFactor: 1,
        sizeFrom,
        sizeTo,
        piecesFrom: 1,
        piecesTo: 1,
        piecesMin: null,
        piecesMax: null,
      },
      rawSnapshot: {},
    },
    variants,
  };
}

/** Piskefløde 0,5 l or sødmælk 1 l: the price per litre is 2x and 1x the price. */
function either(
  week: Week,
  externalId: string,
  totalPrice: number,
  variants = VARIANTS,
): TestOffer {
  return litres(week, externalId, EITHER_TITLE, totalPrice, 0.5, 1, variants);
}

describe("Next-Week Warnings and Watches on a Product's own Unit Price (#149)", () => {
  const openDbs: AppDatabase[] = [];
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  /** What the sources return; a test can add Offers between syncs. */
  function setUp(testOffers: TestOffer[]) {
    const db = createDatabase(":memory:");
    openDbs.push(db);
    const circulars = (["current", "next"] as const).map(
      (week): ExternalCircular => ({
        source: "fake",
        externalId: week,
        chainExternalId: "rema-1000",
        label: week,
        ...WEEKS[week],
        isNonFood: false,
        offerCount: 1,
        rawSnapshot: {},
      }),
    );
    const app = createApp({
      db,
      clock: () => NOW,
      dataSource: {
        sourceName: "fake",
        fetchCirculars: async (chainIds) =>
          circulars.filter((c) => chainIds.includes(c.chainExternalId)),
        fetchOffers: async (id) =>
          testOffers
            .map((t) => t.offer)
            .filter((o) => o.circularExternalId === id),
      },
      variantSource: {
        fetchVariants: async () =>
          new Map(
            testOffers.map(({ offer, variants }) => [
              offer.externalId,
              { status: "read" as const, variants },
            ]),
          ),
      },
    });
    const post = async <T>(path: string, body: unknown = {}): Promise<T> => {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBeLessThan(300);
      return (await res.json()) as T;
    };
    const offer = async (title: string): Promise<OfferDto> => {
      const { groups } = (await (
        await app.request("/api/offers?window=current")
      ).json()) as OffersResponse;
      const found = groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .find((o) => o.title === title);
      expect(found, title).toBeDefined();
      return found!;
    };
    return {
      app,
      post,
      offer,
      sync: () => post("/api/sync"),
      warning: async (title: string): Promise<NextWeekWarningDto | null> =>
        (await offer(title)).nextWeekWarning ?? null,
      watchMatches: async (): Promise<string[]> => {
        const { matches } = (await (
          await app.request("/api/watch-matches")
        ).json()) as WatchMatchesResponse;
        return matches.map((m) => m.watchName).sort();
      },
    };
  }

  it("gives no warning when only another alternative is cheaper next week", async () => {
    // Piskefløde is 16 kr/l now and 20 next week; only sødmælk is 10.
    const { sync, warning } = setUp([
      litres("current", "nu", CREAM_TITLE, 8, 0.5),
      either("next", "naeste", 10),
    ]);
    await sync();

    expect(await warning(CREAM_TITLE)).toBeNull();
  });

  it("shows the upcoming Product's own values", async () => {
    const { sync, warning } = setUp([
      litres("current", "nu", MILK_TITLE, 12, 1),
      either("next", "naeste", 10),
    ]);
    await sync();

    expect(await warning(MILK_TITLE)).toMatchObject({
      kind: "product",
      upcomingProductName: MILK_TITLE,
      upcomingUnitPriceMin: 10,
      upcomingUnitPriceMax: 10,
      upcomingPackSizeDisplay: "1 l",
      savingsPerUnit: 2,
      savingsPercent: 16.7,
    });
  });

  it("picks the upcoming Offer that is cheapest for the Product itself", async () => {
    // For piskefløde, 20 kr/l in the Alternative Offer and 18 on its own.
    const { sync, warning } = setUp([
      litres("current", "nu", CREAM_TITLE, 15, 0.5),
      either("next", "eller", 10),
      litres("next", "alene", CREAM_TITLE, 9, 0.5),
    ]);
    await sync();

    expect(await warning(CREAM_TITLE)).toMatchObject({
      upcomingTitle: CREAM_TITLE,
      upcomingUnitPriceMin: 18,
      savingsPerUnit: 12,
    });
  });

  it("compares each Product with its own current Unit Price", async () => {
    // Now: piskefløde 20 kr/l, sødmælk 10. Next week sødmælk costs the same and
    // is the cheapest per litre, but only piskefløde gets cheaper.
    const { sync, warning } = setUp([
      either("current", "nu", 10),
      litres("next", "floede", CREAM_TITLE, 9, 0.5),
      litres("next", "maelk", MILK_TITLE, 10, 1),
    ]);
    await sync();

    expect(await warning(EITHER_TITLE)).toMatchObject({
      kind: "product",
      upcomingProductName: CREAM_TITLE,
      upcomingUnitPriceMin: 18,
      savingsPerUnit: 2,
      savingsPercent: 10,
    });
  });

  it("warns a Shopping List entry as it warns its Offer", async () => {
    const { sync, post, offer } = setUp([
      either("current", "nu", 10),
      litres("next", "floede", CREAM_TITLE, 9, 0.5),
    ]);
    await sync();
    const current = await offer(EITHER_TITLE);
    expect(current.nextWeekWarning).not.toBeNull();

    const entry = await post<ShoppingListEntryDto>("/api/shopping-list", {
      kind: "offer",
      selectedOfferId: current.id,
      quantity: 1,
    });

    expect(entry.nextWeekWarning).toEqual(current.nextWeekWarning);
  });

  it("compares the Offers' Unit Prices when no Product has its own", async () => {
    const { sync, warning } = setUp([
      either("current", "nu", 10, []),
      either("next", "naeste", 9, []),
    ]);
    await sync();

    expect(await warning(EITHER_TITLE)).toMatchObject({
      upcomingUnitPriceMin: 9,
      upcomingUnitPriceMax: 18,
      upcomingPackSizeDisplay: "0,5–1 l",
      savingsPerUnit: 1,
    });
  });

  it("keeps the Offers' Unit Prices for a Category warning", async () => {
    // Per litre: 10-20 now, 9-18 next week, from other Products.
    const { sync, warning } = setUp([
      either("current", "nu", 10),
      litres(
        "next",
        "naeste",
        "Thise piskefløde 38% eller Naturmælk letmælk 1.5%",
        9,
        0.5,
        1,
        [
          { name: "THISE PISKEFLØDE 38%", size: 0.5, unit: "liter" },
          { name: "NATURMÆLK LETMÆLK 1,5%", size: 1, unit: "liter" },
        ],
      ),
    ]);
    await sync();

    expect(await warning(EITHER_TITLE)).toMatchObject({
      kind: "category",
      upcomingUnitPriceMin: 9,
      upcomingUnitPriceMax: 18,
      upcomingPackSizeDisplay: "0,5–1 l",
      savingsPerUnit: 1,
    });
  });

  it("matches a max Unit Price on the watched Product's own Unit Price only", async () => {
    // The first sync creates the Products; the second stores the watched Offer.
    const offers = [
      litres("current", "floede", CREAM_TITLE, 50, 0.5),
      litres("current", "maelk", MILK_TITLE, 50, 1),
    ];
    const { sync, post, offer, watchMatches } = setUp(offers);
    await sync();
    const productId = async (title: string) =>
      (await offer(title)).products[0]!.id;
    const watched = {
      Fløde: { targetType: "product", targetProductId: await productId(CREAM_TITLE) },
      Mælk: { targetType: "product", targetProductId: await productId(MILK_TITLE) },
    };
    const maxUnitPrice = (thresholdValue: number) => ({
      conditionType: "max_unit_price",
      thresholdValue,
      thresholdUnit: "l",
    });
    const watch = (name: string, target: object, condition: object) =>
      post("/api/watches", {
        name,
        chainIds: ["rema-1000"],
        ...target,
        ...condition,
      });
    await watch("Fløde til 19", watched.Fløde, maxUnitPrice(19));
    await watch("Fløde til 20", watched.Fløde, maxUnitPrice(20));
    await watch("Mælk til 10", watched.Mælk, maxUnitPrice(10));
    await watch("Mælk til 9", watched.Mælk, maxUnitPrice(9));
    // These are about the Offer, from 10 kr/l.
    await watch("Fløde, samlet pris", watched.Fløde, {
      conditionType: "max_total_price",
      thresholdValue: 10,
    });
    await watch(
      "Brand til 10",
      { targetType: "brand", targetQuery: "Karolines Køkken" },
      maxUnitPrice(10),
    );
    await watch(
      "Søgeord til 10",
      { targetType: "keyword", targetQuery: "piskefløde" },
      maxUnitPrice(10),
    );

    offers.push(either("next", "eller", 10));
    await sync();

    expect(await watchMatches()).toEqual([
      "Brand til 10",
      "Fløde til 20",
      "Fløde, samlet pris",
      "Mælk til 10",
      "Søgeord til 10",
    ]);
  });
});
