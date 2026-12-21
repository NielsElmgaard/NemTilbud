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
  OfferDto,
  OffersResponse,
  ProductPriceHistoryResponse,
} from "../../src/shared/types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_MONDAY = Date.parse("2026-11-02T00:00:00.000Z");
const CREAM_NAME = "Karolines Køkken piskefløde 36%";
const MILK_NAME = "Arla sødmælk 3.5%";
const DAIRY_TITLE = `${CREAM_NAME} eller ${MILK_NAME}`;
const VARIANTS: OfferVariant[] = [
  { name: "PISKEFLØDE 36%", size: 0.5, unit: "liter" },
  { name: "SØDMÆLK 3,5%", size: 1, unit: "liter" },
];

interface WeekOffer {
  title: string;
  totalPrice: number;
  /** The lowest and highest size, in litres. */
  litres: [number, number];
  variants?: OfferVariant[];
}

/** 10 kr. for 0,5–1 l: 10–20 kr/l, where the milk is 10 and the cream 20. */
const DAIRY: WeekOffer = {
  title: DAIRY_TITLE,
  totalPrice: 10,
  litres: [0.5, 1],
  variants: VARIANTS,
};
const DAIRY_WITHOUT_VARIANTS: WeekOffer = { ...DAIRY, variants: undefined };
/** 12 kr/l */
const MILK: WeekOffer = { title: MILK_NAME, totalPrice: 12, litres: [1, 1] };
/** 14 kr/l */
const CREAM: WeekOffer = { title: CREAM_NAME, totalPrice: 7, litres: [0.5, 0.5] };

describe("Price history and Price Verdict of a Product's own Unit Price (#148)", () => {
  const openDbs: AppDatabase[] = [];
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  /** Syncs one Circular per week; the clock stays in the last week. */
  async function syncWeeks(...weeks: WeekOffer[][]) {
    const db = createDatabase(":memory:");
    openDbs.push(db);
    let now = new Date(FIRST_MONDAY);
    let circulars: ExternalCircular[] = [];
    let offers: ExternalOffer[] = [];
    let variants = new Map<string, OfferVariant[]>();
    const app = createApp({
      db,
      clock: () => now,
      dataSource: {
        sourceName: "fake",
        fetchCirculars: async (chainIds) =>
          circulars.filter((c) => chainIds.includes(c.chainExternalId)),
        fetchOffers: async () => offers,
      },
      variantSource: {
        fetchVariants: async () =>
          new Map(
            [...variants].map(([id, list]) => [id, { status: "read", variants: list }]),
          ),
      },
    });

    for (const [week, weekOffers] of weeks.entries()) {
      const start = FIRST_MONDAY + week * 7 * DAY_MS;
      now = new Date(start + 2 * DAY_MS);
      const validity = {
        validFrom: new Date(start).toISOString(),
        validTo: new Date(start + 7 * DAY_MS - 1000).toISOString(),
        publishedAt: new Date(start - 5 * DAY_MS).toISOString(),
      };
      const circularId = `uge-${week}`;
      circulars = [
        {
          source: "fake",
          externalId: circularId,
          chainExternalId: "rema-1000",
          label: circularId,
          ...validity,
          isNonFood: false,
          offerCount: weekOffers.length,
          rawSnapshot: {},
        },
      ];
      variants = new Map();
      offers = weekOffers.map((offer, index) => {
        const externalId = `${circularId}-${index}`;
        if (offer.variants) {
          variants.set(externalId, offer.variants);
        }
        return {
          source: "fake",
          externalId,
          circularExternalId: circularId,
          chainExternalId: "rema-1000",
          title: offer.title,
          description: null,
          totalPrice: offer.totalPrice,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...validity,
          circularPage: 1,
          rawQuantity: {
            unitSymbol: "l",
            siUnitSymbol: "l",
            siFactor: 1,
            sizeFrom: offer.litres[0],
            sizeTo: offer.litres[1],
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: {},
        };
      });
      const res = await app.request("/api/sync", { method: "POST" });
      expect(res.status).toBe(200);
    }

    const offerDtos = async (query = ""): Promise<OfferDto[]> => {
      const res = await app.request(`/api/offers?window=current${query}`);
      const body = (await res.json()) as OffersResponse;
      return body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
    };
    return {
      offerDtos,
      async history(name: string): Promise<ProductPriceHistoryResponse> {
        const { id } = db.sqlite!
          .prepare("SELECT id FROM products WHERE name = ?")
          .get(name) as { id: string };
        const res = await app.request(`/api/products/${id}/history`);
        return (await res.json()) as ProductPriceHistoryResponse;
      },
      /** The only current Offer, and its Products' verdicts by name. */
      async verdicts() {
        const dtos = await offerDtos();
        expect(dtos).toHaveLength(1);
        const offer = dtos[0]!;
        return {
          card: offer.priceVerdict,
          products: Object.fromEntries(
            offer.products.map((p) => [p.name, p.priceVerdict]),
          ),
        };
      },
    };
  }

  it("shows each Product's own Unit Price and pack size, also after the Offer expires", async () => {
    const { history } = await syncWeeks([DAIRY], [MILK, CREAM]);

    const milk = await history(MILK_NAME);
    expect(milk.points).toMatchObject([
      {
        title: DAIRY_TITLE,
        isExpired: true,
        unitPrice: 10,
        unitPriceMin: 10,
        unitPriceMax: 10,
        packSizeDisplay: "1 l",
      },
      { title: MILK_NAME, isExpired: false, unitPrice: 12, packSizeDisplay: "1 l" },
    ]);
    expect(milk.summary).toMatchObject({
      medianUnitPrice: 11,
      minUnitPrice: 10,
      maxUnitPrice: 12,
    });

    const cream = await history(CREAM_NAME);
    expect(cream.points).toMatchObject([
      { unitPrice: 20, unitPriceMin: 20, unitPriceMax: 20, packSizeDisplay: "0,5 l" },
      { unitPrice: 14, packSizeDisplay: "0,5 l" },
    ]);
    expect(cream.summary).toMatchObject({
      medianUnitPrice: 17,
      minUnitPrice: 14,
      maxUnitPrice: 20,
    });
  });

  it("uses the Offer's Unit Price for a Product without its own", async () => {
    const { history } = await syncWeeks([{ ...DAIRY, variants: [VARIANTS[1]!] }]);

    expect((await history(MILK_NAME)).points).toMatchObject([
      { unitPrice: 10, packSizeDisplay: "1 l" },
    ]);
    expect((await history(CREAM_NAME)).points).toMatchObject([
      { unitPrice: 15, unitPriceMin: 10, unitPriceMax: 20, packSizeDisplay: "0,5–1 l" },
    ]);
  });

  it("compares each Product's own Unit Price with its own history, and shows the best on the card", async () => {
    const { verdicts, offerDtos } = await syncWeeks(
      [MILK, CREAM],
      [MILK, CREAM],
      [DAIRY],
    );

    const { card, products } = await verdicts();
    expect(products[MILK_NAME]).toMatchObject({
      status: "great",
      currentUnitPrice: 10,
      medianUnitPrice: 12,
      minUnitPrice: 10,
      maxUnitPrice: 12,
      deltaPercent: -16.7,
    });
    expect(products[CREAM_NAME]).toMatchObject({
      status: "high",
      currentUnitPrice: 20,
      medianUnitPrice: 14,
      minUnitPrice: 14,
      maxUnitPrice: 20,
      deltaPercent: 42.9,
    });
    expect(card).toEqual(products[MILK_NAME]);
    expect(await offerDtos("&goodOffersOnly=true")).toHaveLength(1);
  });

  it("uses own Unit Prices from earlier Alternative Offers in the verdict's history", async () => {
    const { verdicts } = await syncWeeks([DAIRY], [DAIRY], [MILK]);

    // Two weeks at the milk's own 10 kr/l, not the Offers' 15.
    expect((await verdicts()).card).toMatchObject({
      status: "high",
      currentUnitPrice: 12,
      medianUnitPrice: 10,
      deltaPercent: 20,
    });
  });

  it("uses the Offer's Unit Price throughout when no Product has its own", async () => {
    const { verdicts, offerDtos, history } = await syncWeeks(
      [MILK, CREAM],
      [MILK, CREAM],
      [DAIRY_WITHOUT_VARIANTS],
    );

    const { card, products } = await verdicts();
    expect(products[MILK_NAME]).toMatchObject({
      status: "high",
      currentUnitPrice: 15,
      medianUnitPrice: 12,
      deltaPercent: 25,
    });
    expect(products[CREAM_NAME]).toMatchObject({
      status: "high",
      currentUnitPrice: 15,
      medianUnitPrice: 14,
      deltaPercent: 7.1,
    });
    expect(card).toEqual(products[CREAM_NAME]);
    expect(await offerDtos("&goodOffersOnly=true")).toHaveLength(0);
    expect((await history(MILK_NAME)).points.map((p) => p.unitPrice)).toEqual([
      12, 12, 15,
    ]);
  });
});
