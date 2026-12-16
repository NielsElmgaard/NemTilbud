import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OffersResponse } from "../../src/shared/types.js";

const NOW = new Date("2026-11-30T10:00:00.000Z");

const CIRCULAR_WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T11:00:00.000Z",
};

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

async function syncAndFetchOffers(
  offersFixture: ExternalOffer[],
  chainId = "rema-1000",
): Promise<Map<string, OffersResponse["groups"][number]["bestOffer"]>> {
  const db = createDatabase(":memory:");
  try {
    const circularId = `${chainId}-w49`;
    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          [chainId]: [
            {
              source: "fake",
              externalId: circularId,
              chainExternalId: chainId,
              label: "Uge 49",
              ...CIRCULAR_WINDOW,
              isNonFood: false,
              offerCount: offersFixture.length,
              rawSnapshot: { id: circularId },
            },
          ],
        },
        {
          [circularId]: offersFixture.map((offer) => ({
            ...offer,
            circularExternalId: circularId,
            chainExternalId: chainId,
          })),
        },
      ),
      clock: () => NOW,
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const offersRes = await app.request("/api/offers?includeNonFood=true");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;
    const allOffers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    return new Map(allOffers.map((o) => [o.externalId, o]));
  } finally {
    db.close();
  }
}

function makeOffer(
  overrides: Partial<ExternalOffer> & {
    externalId: string;
    title: string;
    totalPrice: number;
  },
): ExternalOffer {
  return {
    source: "fake",
    circularExternalId: "rema-1000-w49",
    chainExternalId: "rema-1000",
    description: null,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...CIRCULAR_WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: overrides.externalId },
    ...overrides,
  };
}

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

function gramQuantity(grams: number) {
  return {
    unitSymbol: "g",
    siUnitSymbol: "kg",
    siFactor: 0.001,
    sizeFrom: grams,
    sizeTo: grams,
    piecesFrom: 1,
    piecesTo: 1,
    piecesMin: null,
    piecesMax: null,
  };
}

describe("Ticket #70 Lidl Plus & Netto+ member pricing (HTTP API + SQLite seam)", () => {
  it("adopts the Lidl Plus price as the primary price and keeps the non-member promotional price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-agurk",
          title: "Agurk",
          description:
            "Klasse 1. Pr. stk. 8,00 8.- Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
          totalPrice: 8,
          rawQuantity: PIECE_QUANTITY,
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-agurk")).toMatchObject({
      totalPrice: 6,
      nonMemberPrice: 8,
      memberRequirement: {
        label: "Lidl Plus",
        minBasketSpend: null,
        priceUnparsed: false,
      },
      unitPriceMin: 6,
      unitPriceMax: 6,
      standardUnit: "stk",
    });
  });

  it("adopts the Lidl coupon price (Kuponpris) as the primary price with a Lidl Plus requirement", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-faxe-kondi",
          title: "FAXE KONDI",
          description:
            "Ekskl. pant. 24 x 330 ml. Pr. l 8,71 Sælges kun i hele rammer 69¹.- Kuponpris³ Maks. 3 pk. pr. kunde 59.- Pr. l 7,45",
          totalPrice: 69,
          rawQuantity: {
            unitSymbol: "ml",
            siUnitSymbol: "l",
            siFactor: 0.001,
            sizeFrom: 330,
            sizeTo: 330,
            piecesFrom: 24,
            piecesTo: 24,
            piecesMin: null,
            piecesMax: null,
          },
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-faxe-kondi")).toMatchObject({
      totalPrice: 59,
      nonMemberPrice: 69,
      memberRequirement: { label: "Lidl Plus", priceUnparsed: false },
      unitPriceMin: 7.45,
      standardUnit: "l",
    });
  });

  it("marks coupon offers whose upstream price is already the coupon price as app-only Lidl Plus", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-risalamande",
          title: "KAROLINES KØKKEN Risalamande",
          description: "450 g. Pr. kg 26,67 Kuponpris³ Maks. 3 stk. pr. kunde 12.- 17,95",
          totalPrice: 12,
          rawQuantity: gramQuantity(450),
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-risalamande")).toMatchObject({
      totalPrice: 12,
      nonMemberPrice: null,
      memberRequirement: { label: "Lidl Plus", priceUnparsed: false },
      unitPriceMin: 26.67,
      standardUnit: "kg",
    });
  });

  it("keeps the stated non-member price when the upstream price is already the Lidl Plus price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-plus-upstream",
          title: "Diverse værktøj",
          description: "Pris uden Lidl Plus 69,00 pr. stk.",
          totalPrice: 49,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-plus-upstream")).toMatchObject({
      totalPrice: 49,
      nonMemberPrice: 69,
      memberRequirement: { label: "Lidl Plus" },
    });
  });

  it("adopts the Netto+ '+ PRIS' price as the primary price with an aligned Unit Price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-salat",
          title: "Salatmesteren pålægssalat",
          description:
            "150 g. Pr. kg 80,00 + PRIS 10:- Pr. kg 66,67 Gælder kun med Netto+ appen",
          totalPrice: 12,
          rawQuantity: gramQuantity(150),
        }),
        makeOffer({
          externalId: "netto-ribena",
          title: "Ribena",
          description:
            "85 cl. + pant.\nPr. færdigblandet liter 3,92\n+ PRIS 18:-\nPr. færdigblandet liter 3,53\nGælder kun med Netto+ appen",
          totalPrice: 20,
          rawQuantity: null,
        }),
      ],
      "netto",
    );

    expect(byExtId.get("netto-salat")).toMatchObject({
      totalPrice: 10,
      nonMemberPrice: 12,
      memberRequirement: {
        label: "Netto+",
        minBasketSpend: null,
        priceUnparsed: false,
      },
      unitPriceMin: 66.67,
      standardUnit: "kg",
    });
    expect(byExtId.get("netto-ribena")).toMatchObject({
      totalPrice: 18,
      nonMemberPrice: 20,
      memberRequirement: { label: "Netto+" },
    });
  });

  it("marks Netto+ app-only offers with the Netto+ requirement and keeps the upstream price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-broccoli",
          title: "Dansk broccoli",
          description: "Gælder kun med Netto+ appen. Pr. stk. Danmark.",
          totalPrice: 12,
          rawQuantity: PIECE_QUANTITY,
        }),
      ],
      "netto",
    );

    expect(byExtId.get("netto-broccoli")).toMatchObject({
      totalPrice: 12,
      nonMemberPrice: null,
      memberRequirement: {
        label: "Netto+",
        minBasketSpend: null,
        priceUnparsed: false,
      },
    });
  });

  it("leaves offers without a Member Requirement untouched", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-plain",
          title: "Bananer",
          description: "Pr. kg 12,00 12.-",
          totalPrice: 12,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-plain")).toMatchObject({
      totalPrice: 12,
      nonMemberPrice: null,
      memberRequirement: null,
    });
  });
});
