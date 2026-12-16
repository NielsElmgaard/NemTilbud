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

describe("Ticket #55 Unit Price normalization quality (HTTP API + SQLite seam)", () => {
  it("does not turn subsequent discount percentage lines (Pr. l 51,43\\n-21 %) into bogus unit price ranges", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "discount-newline-l",
        title: "Olivenolie",
        description: "350 ml\nPr. l 51,43\n-21 %",
        totalPrice: 18,
        rawQuantity: {
          unitSymbol: "ml",
          siUnitSymbol: "l",
          siFactor: 0.001,
          sizeFrom: 350,
          sizeTo: 350,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "discount-newline-kg-no-size",
        title: "Fersk kylling",
        description: "Pr. kg 14,12\n-55 %",
        totalPrice: 12,
        rawQuantity: null,
      }),
    ]);

    expect(byExtId.get("discount-newline-l")).toMatchObject({
      unitPriceMin: 51.43,
      unitPriceMax: 51.43,
      standardUnit: "l",
    });

    expect(byExtId.get("discount-newline-kg-no-size")).toMatchObject({
      unitPriceMin: 14.12,
      unitPriceMax: 14.12,
      standardUnit: "kg",
    });
  });

  it("parses Danish thousand separators (2.800,00) accurately without truncating by 1000x", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "thousand-sep-range",
        title: "Santa Maria Krydderier",
        description: "5-92 g. Max. kg pris 2.800,00.",
        totalPrice: 14,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 5,
          sizeTo: 92,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "thousand-sep-explicit-only",
        title: "Safran Krydderi",
        description: "Max. kg pris 2.800,00.",
        totalPrice: 14,
        rawQuantity: null,
      }),
      makeOffer({
        externalId: "thousand-sep-suffix",
        title: "Vaniljestang",
        description: "1.250,50 kr./kg",
        totalPrice: 25,
        rawQuantity: null,
      }),
    ]);

    expect(byExtId.get("thousand-sep-range")).toMatchObject({
      unitPriceMin: 152.17,
      unitPriceMax: 2800,
      standardUnit: "kg",
      packSizeDisplay: "5–92 g",
    });

    expect(byExtId.get("thousand-sep-explicit-only")).toMatchObject({
      unitPriceMin: 2800,
      unitPriceMax: 2800,
      standardUnit: "kg",
    });

    expect(byExtId.get("thousand-sep-suffix")).toMatchObject({
      unitPriceMin: 1250.5,
      unitPriceMax: 1250.5,
      standardUnit: "kg",
    });
  });

  it("rejects inconsistent printed unit tokens (Stk.-pris 34,29 on 12 kr 350 ml) in favor of pack-size calculation", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "typo-stk-pris-with-raw-ml",
        title: "Sojasauce",
        description: "350 ml. Stk.-pris 34,29",
        totalPrice: 12,
        rawQuantity: {
          unitSymbol: "ml",
          siUnitSymbol: "l",
          siFactor: 0.001,
          sizeFrom: 350,
          sizeTo: 350,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "typo-stk-pris-with-underreported-stk",
        title: "Teriyaki sauce",
        description: "350 ml. Stk.-pris 34,29",
        totalPrice: 12,
        rawQuantity: {
          unitSymbol: "stk",
          siUnitSymbol: "stk",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "typo-stk-pris-text-only",
        title: "Chilisauce",
        description: "350 ml\nStk.-pris 34,29",
        totalPrice: 12,
        rawQuantity: null,
      }),
    ]);

    expect(byExtId.get("typo-stk-pris-with-raw-ml")).toMatchObject({
      unitPriceMin: 34.29,
      unitPriceMax: 34.29,
      standardUnit: "l",
      packSizeDisplay: "350 ml",
    });

    expect(byExtId.get("typo-stk-pris-with-underreported-stk")).toMatchObject({
      unitPriceMin: 34.29,
      unitPriceMax: 34.29,
      standardUnit: "l",
      packSizeDisplay: "350 ml",
    });

    expect(byExtId.get("typo-stk-pris-text-only")).toMatchObject({
      unitPriceMin: 34.29,
      unitPriceMax: 34.29,
      standardUnit: "l",
      packSizeDisplay: "350 ml",
    });
  });

  it("aligns the Unit Price with the Coop member price after subtracting Medlemsrabat (Kg-pris 39,75. Medlemsrabat: 7,05)", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "member-discount-butter",
          title: "Smørbar",
          description: "200 g. Kg-pris 39,75. Medlemsrabat: 7,05",
          totalPrice: 15,
          rawQuantity: {
            unitSymbol: "g",
            siUnitSymbol: "kg",
            siFactor: 0.001,
            sizeFrom: 200,
            sizeTo: 200,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
        }),
        makeOffer({
          externalId: "member-discount-no-pack",
          title: "Specialprodukt",
          description: "Kg-pris 39,75. Medlemsrabat: 7,05",
          totalPrice: 15,
          rawQuantity: null,
        }),
      ],
      "365discount",
    );

    expect(byExtId.get("member-discount-butter")).toMatchObject({
      totalPrice: 7.95,
      unitPriceMin: 39.75,
      unitPriceMax: 39.75,
      standardUnit: "kg",
      packSizeDisplay: "200 g",
    });

    expect(byExtId.get("member-discount-no-pack")).toMatchObject({
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
    });
  });

  it("strips non-promotional Lidl Plus clauses and calculates multi-buy Ta' 2 for 100.- accurately", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-plus-multibuy",
          title: "Kaffe",
          description: "Ta' 2 for 100.-\nPris uden Lidl Plus 69,00 pr. stk.",
          totalPrice: 100,
          rawQuantity: null,
        }),
        makeOffer({
          externalId: "lidl-plus-multibuy-same-line",
          title: "Kaffe bønner",
          description: "Pris uden Lidl Plus 69,00 pr. stk. Ta' 2 pk. for 100.-",
          totalPrice: 100,
          rawQuantity: null,
        }),
        makeOffer({
          externalId: "lidl-plus-no-pack",
          title: "Diverse værktøj",
          description: "Pris uden Lidl Plus 69,00 pr. stk.",
          totalPrice: 49,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-plus-multibuy")).toMatchObject({
      minBuyQuantity: 2,
      unitPriceMin: 50,
      unitPriceMax: 50,
      standardUnit: "stk",
    });

    expect(byExtId.get("lidl-plus-multibuy-same-line")).toMatchObject({
      minBuyQuantity: 2,
      unitPriceMin: 50,
      unitPriceMax: 50,
      standardUnit: "stk",
    });

    expect(byExtId.get("lidl-plus-no-pack")).toMatchObject({
      minBuyQuantity: 1,
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
    });
  });

  it("calculates a single Unit Price from the drained (smaller) weight for slash-delimited drained/gross weights (170/340 g)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "drained-weight-null-raw",
        title: "Grønlandske rejer i lage",
        description: "170/340 g",
        totalPrice: 17,
        rawQuantity: null,
      }),
      makeOffer({
        externalId: "drained-weight-with-range-raw",
        title: "Syltede rødbeder",
        description: "240/430 g",
        totalPrice: 24,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 240,
          sizeTo: 430,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
    ]);

    expect(byExtId.get("drained-weight-null-raw")).toMatchObject({
      unitPriceMin: 100,
      unitPriceMax: 100,
      standardUnit: "kg",
      packSizeDisplay: "170 g",
    });

    expect(byExtId.get("drained-weight-with-range-raw")).toMatchObject({
      unitPriceMin: 100,
      unitPriceMax: 100,
      standardUnit: "kg",
      packSizeDisplay: "240 g",
    });
  });

  it("preserves multipack multipliers in mixed multipack/single-size descriptions (4 x 150 eller 1350 ml)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "mixed-multipack-null-raw",
        title: "Arla Yoghurt",
        description: "4 x 150 eller 1350 ml",
        totalPrice: 29,
        rawQuantity: null,
      }),
      makeOffer({
        externalId: "mixed-multipack-underreported-raw",
        title: "Arla Cultura",
        description: "4 x 150 eller 1350 ml",
        totalPrice: 29,
        rawQuantity: {
          unitSymbol: "ml",
          siUnitSymbol: "l",
          siFactor: 0.001,
          sizeFrom: 150,
          sizeTo: 1350,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "mixed-multipack-both-units",
        title: "Danone Activia",
        description: "4 x 150 ml eller 1350 ml",
        totalPrice: 29,
        rawQuantity: null,
      }),
      makeOffer({
        externalId: "mixed-multipack-reversed",
        title: "Cheasy Yoghurt",
        description: "1350 eller 4 x 150 ml",
        totalPrice: 29,
        rawQuantity: null,
      }),
      makeOffer({
        externalId: "mixed-multipack-cross-unit",
        title: "Faxe Kondi",
        description: "6 x 33 cl eller 1,5 l",
        totalPrice: 25,
        rawQuantity: null,
      }),
    ]);

    expect(byExtId.get("mixed-multipack-null-raw")).toMatchObject({
      unitPriceMin: 21.48,
      unitPriceMax: 48.33,
      standardUnit: "l",
      packSizeDisplay: "600–1350 ml",
    });

    expect(byExtId.get("mixed-multipack-underreported-raw")).toMatchObject({
      unitPriceMin: 21.48,
      unitPriceMax: 48.33,
      standardUnit: "l",
      packSizeDisplay: "600–1350 ml",
    });

    expect(byExtId.get("mixed-multipack-both-units")).toMatchObject({
      unitPriceMin: 21.48,
      unitPriceMax: 48.33,
      standardUnit: "l",
      packSizeDisplay: "600–1350 ml",
    });

    expect(byExtId.get("mixed-multipack-reversed")).toMatchObject({
      unitPriceMin: 21.48,
      unitPriceMax: 48.33,
      standardUnit: "l",
      packSizeDisplay: "600–1350 ml",
    });

    expect(byExtId.get("mixed-multipack-cross-unit")).toMatchObject({
      unitPriceMin: 12.63,
      unitPriceMax: 16.67,
      standardUnit: "l",
      packSizeDisplay: "1,5–1,98 l",
    });
  });

  it("ignores decimal price suffixes before Stk., treats bag liter sizes as capacity rather than liquid volume, and parses Danish rl. roll counts (#59)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "banana-decimal-stk",
        title: "Rainforestbanan",
        description: "Klasse 1. Pr. stk. 2,00 Stk.",
        totalPrice: 2,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "trash-bags-capacity",
        title: "Skrald-let affaldsposer",
        description: "15 eller 20 liter. Pr. stk. max. 0,34 Normalpris 10,25",
        totalPrice: 5.12,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "freezer-bags-capacity",
        title: "Fryseposer eller bagepapir",
        description: "2, 4 eller 8 liter fryseposer eller 12 ark bagepapir.\nPr. stk. max. 0,42",
        totalPrice: 5,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "lambi-rl-rolls",
        title: "Lambi everyday toiletpapir eller classic køkkenrulle",
        description: "8 rl. toiletpapir eller 4 rl. køkkenrulle.\nPr. kg max. 37,19",
        totalPrice: 18,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
    ]);

    expect(byExtId.get("banana-decimal-stk")).toMatchObject({
      unitPriceMin: 2,
      unitPriceMax: 2,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });

    expect(byExtId.get("trash-bags-capacity")).toMatchObject({
      unitPriceMin: 0.34,
      unitPriceMax: 0.34,
      standardUnit: "stk",
    });

    expect(byExtId.get("freezer-bags-capacity")).toMatchObject({
      unitPriceMin: 0.42,
      unitPriceMax: 0.42,
      standardUnit: "stk",
    });

    expect(byExtId.get("lambi-rl-rolls")).toMatchObject({
      unitPriceMin: 2.25,
      unitPriceMax: 4.5,
      standardUnit: "stk",
      packSizeDisplay: "4–8 ruller",
    });
  });

  it("keeps non-food capacity and weight specs (1,5 l espresso tank, 30 l backpack, Vægt 300 g) as kr/stk while still computing multi-pack counts (#59)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "nonfood-espresso-capacity",
        title: "SILVERCREST Espressomaskine",
        description: "Aftagelig vandtank: 1,5 l. 15 bar.",
        totalPrice: 499,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "nonfood-backpack-volume",
        title: "CRIVIT Vandrerygsæk",
        description: "Volumen: ca. 30 l.",
        totalPrice: 99,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "nonfood-hairdryer-weight",
        title: "CIEN Mini-hårtørrer",
        description: "Vægt 300 g. Effekt: 800 W",
        totalPrice: 199,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "nonfood-candles-4pak",
        title: "Laklys, lysestager eller vase",
        description: "4-pak H15 cm",
        totalPrice: 29,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
    ]);

    expect(byExtId.get("nonfood-espresso-capacity")).toMatchObject({
      unitPriceMin: 499,
      unitPriceMax: 499,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });

    expect(byExtId.get("nonfood-backpack-volume")).toMatchObject({
      unitPriceMin: 99,
      unitPriceMax: 99,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });

    expect(byExtId.get("nonfood-hairdryer-weight")).toMatchObject({
      unitPriceMin: 199,
      unitPriceMax: 199,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });

    expect(byExtId.get("nonfood-candles-4pak")).toMatchObject({
      unitPriceMin: 7.25,
      unitPriceMax: 7.25,
      standardUnit: "stk",
      packSizeDisplay: "4-pak",
    });
  });

  it("handles rawQuantity piecesFrom when size is total pack weight, applies v/N multi-buy packs to text ranges, trusts Stk. pris on 1 pcs defaults, and keeps pr.-person menu prices unsplit (#59)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "entrecote-total-weight",
        title: "ARGENTINSK ENTRECOTE",
        description: "SKARP PRIS\nKg pris 349,88.",
        totalPrice: 139.95,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 400,
          sizeTo: 400,
          piecesFrom: 2,
          piecesTo: 2,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "vaniljebudding-2pak-total",
        title: "DR. OETKER Vaniljebudding",
        description: "2-pak. 160 g. Pr. kg 93,44",
        totalPrice: 14.95,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 160,
          sizeTo: 160,
          piecesFrom: 2,
          piecesTo: 2,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "tulip-bacon-500g",
        title: "TULIP Bacon i tern eller skiver",
        description: "500 g. Pr. kg 78,00",
        totalPrice: 39,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 100,
          sizeTo: 250,
          piecesFrom: 2,
          piecesTo: 5,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "tena-v3-stk",
        title: "TENA ELLER LIBRESSE",
        description: "Bind eller Trusseindlæg. Flere varianter. 6-60 stk. Max. stk. pris v/3 stk. 5,55.",
        totalPrice: 99.95,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 3,
          piecesTo: 3,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "stagelys-explicit-stk",
        title: "STAGELYS",
        description: "Rillede i Hvid, Grøn eller Aubergine.2,2x17,5 cm. Brændetid 5 timer. Stk. pris 6,25.",
        totalPrice: 25,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "nytaarsmenu-per-person",
        title: "NYTÅRSMENU",
        description: "PR. PERSON MINIMUM 2 KUVERTER",
        totalPrice: 350,
        rawQuantity: {
          unitSymbol: "pcs",
          siUnitSymbol: "pcs",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: 2,
          piecesMax: null,
        },
      }),
    ]);

    expect(byExtId.get("entrecote-total-weight")).toMatchObject({
      unitPriceMin: 349.88,
      unitPriceMax: 349.88,
      standardUnit: "kg",
      packSizeDisplay: "400 g",
    });

    expect(byExtId.get("vaniljebudding-2pak-total")).toMatchObject({
      unitPriceMin: 93.44,
      unitPriceMax: 93.44,
      standardUnit: "kg",
      packSizeDisplay: "160 g",
    });

    expect(byExtId.get("tulip-bacon-500g")).toMatchObject({
      unitPriceMin: 78,
      unitPriceMax: 78,
      standardUnit: "kg",
      packSizeDisplay: "500 g",
    });

    expect(byExtId.get("tena-v3-stk")).toMatchObject({
      unitPriceMin: 0.56,
      unitPriceMax: 5.55,
      standardUnit: "stk",
    });

    expect(byExtId.get("stagelys-explicit-stk")).toMatchObject({
      unitPriceMin: 6.25,
      unitPriceMax: 6.25,
      standardUnit: "stk",
    });

    expect(byExtId.get("nytaarsmenu-per-person")).toMatchObject({
      unitPriceMin: 350,
      unitPriceMax: 350,
      standardUnit: "stk",
      minBuyQuantity: 2,
    });
  });

  it("preserves unit price ranges for multipack count ranges (15-18 x 33 cl) and multi-size multipacks (12 x 33 cl eller 12 x 25 cl) (#59)", async () => {
    const byExtId = await syncAndFetchOffers([
      makeOffer({
        externalId: "multipack-piece-range",
        title: "TUBORG/CARLSBERG Øl",
        description: "15-18 x 33 cl. Pr. l maks. 13,94",
        totalPrice: 69,
        rawQuantity: {
          unitSymbol: "cl",
          siUnitSymbol: "l",
          siFactor: 0.01,
          sizeFrom: 33,
          sizeTo: 33,
          piecesFrom: 15,
          piecesTo: 18,
          piecesMin: null,
          piecesMax: null,
        },
      }),
      makeOffer({
        externalId: "multipack-two-sizes",
        title: "GRIMBERGEN ELLER 1664",
        description: "1664 Blanc 12 x 33 cl eller Grimbergen 12 x 25 cl. Max. literpris 23,00.",
        totalPrice: 69,
        rawQuantity: {
          unitSymbol: "cl",
          siUnitSymbol: "l",
          siFactor: 0.01,
          sizeFrom: 25,
          sizeTo: 33,
          piecesFrom: 12,
          piecesTo: 12,
          piecesMin: null,
          piecesMax: null,
        },
      }),
    ]);

    expect(byExtId.get("multipack-piece-range")).toMatchObject({
      unitPriceMin: 11.62,
      unitPriceMax: 13.94,
      standardUnit: "l",
      packSizeDisplay: "15–18 x 33 cl",
    });

    expect(byExtId.get("multipack-two-sizes")).toMatchObject({
      unitPriceMin: 17.42,
      unitPriceMax: 23,
      standardUnit: "l",
      packSizeDisplay: "12 x 25–33 cl",
    });
  });
});
