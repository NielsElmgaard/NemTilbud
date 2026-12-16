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
        memberPriceUnparsed: false,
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
      memberRequirement: { label: "Lidl Plus", memberPriceUnparsed: false },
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
      memberRequirement: { label: "Lidl Plus", memberPriceUnparsed: false },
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
        memberPriceUnparsed: false,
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
        memberPriceUnparsed: false,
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

describe("Ticket #71 Coop membership, minimum-spend, unit-price-only and unparsed member pricing (HTTP API + SQLite seam)", () => {
  it("subtracts the 365discount Medlemsrabat from the non-member price and labels it Coop-medlem", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "365-lurpak",
          title: "Lurpak smør eller smørbar",
          description:
            "Maks. 3 pakker pr. kunde\n200 g. Kg-pris 39,75. Medlemsrabat: 7,05.\nEt medlemskab af Coop koster et engangsbeløb på 200 kr. Læs mere på medlem.coop.dk\nPris ikke-medlem 15,00",
          totalPrice: 15,
          rawQuantity: gramQuantity(200),
        }),
      ],
      "365discount",
    );

    expect(byExtId.get("365-lurpak")).toMatchObject({
      totalPrice: 7.95,
      nonMemberPrice: 15,
      memberRequirement: {
        label: "Coop-medlem",
        minBasketSpend: null,
        memberPriceUnparsed: false,
      },
      unitPriceMin: 39.75,
      unitPriceMax: 39.75,
      standardUnit: "kg",
    });
  });

  it("adopts an explicit 365discount Medlemspris and ignores the 'medlemsbonus' disclaimer", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "365-kaffe",
          title: "Kaffe",
          description: "400 g. Medlemspris 25,00. Pris ikke-medlem 35,00",
          totalPrice: 35,
          rawQuantity: gramQuantity(400),
        }),
        makeOffer({
          externalId: "365-julestjerne",
          title: "Julestjerne",
          description: "Flere farver. 5% medlemsbonus gælder ikke for denne vare",
          totalPrice: 30,
          rawQuantity: PIECE_QUANTITY,
        }),
      ],
      "365discount",
    );

    expect(byExtId.get("365-kaffe")).toMatchObject({
      totalPrice: 25,
      nonMemberPrice: 35,
      memberRequirement: { label: "Coop-medlem", memberPriceUnparsed: false },
      unitPriceMin: 62.5,
      standardUnit: "kg",
    });
    expect(byExtId.get("365-julestjerne")).toMatchObject({
      totalPrice: 30,
      nonMemberPrice: null,
      memberRequirement: null,
    });
  });

  it("extracts the minimum basket spend of Lidl coupons without treating it as a price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-olie",
          title: "VITA D'OR olie",
          description:
            "1 l. Pr. l 12,00 Maks. 3 stk. pr. kunde.\nKuponpris ved køb på min. 200 kr.",
          totalPrice: 12,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );

    expect(byExtId.get("lidl-olie")).toMatchObject({
      totalPrice: 12,
      nonMemberPrice: null,
      memberRequirement: {
        label: "Lidl Plus",
        minBasketSpend: 200,
        memberPriceUnparsed: false,
      },
      unitPriceMin: 12,
      standardUnit: "l",
    });
  });

  it("derives the member total price from pack size × member Unit Price when only the Unit Price is printed", async () => {
    const lidl = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-loeg",
          title: "Danske løg",
          description: "Klasse 1. 2 kg. Pr. kg 6,00\nMed Lidl Plus³\nPr. kg 5,00",
          totalPrice: 12,
          rawQuantity: gramQuantity(2000),
        }),
        makeOffer({
          externalId: "lidl-and",
          title: "CULINEA Hel and",
          description: "Dybfrost\n2400 g. Pr. kg 28,75\nMed Lidl Plus³\nPr. kg 24,58",
          totalPrice: 69,
          rawQuantity: gramQuantity(2400),
        }),
      ],
      "lidl",
    );
    const netto = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-vin",
          title: "Rock&Roots rødvin",
          description:
            "75 cl. Rødvin eller hvidvin. Pr. liter 52,00. Gælder kun med Netto+ appen. Pr. liter 42,67",
          totalPrice: 39,
          rawQuantity: null,
        }),
      ],
      "netto",
    );

    expect(lidl.get("lidl-loeg")).toMatchObject({
      totalPrice: 10,
      nonMemberPrice: 12,
      memberRequirement: { label: "Lidl Plus", memberPriceUnparsed: false },
      unitPriceMin: 5,
      standardUnit: "kg",
    });
    expect(lidl.get("lidl-and")).toMatchObject({
      totalPrice: 59,
      nonMemberPrice: 69,
      unitPriceMin: 24.58,
      standardUnit: "kg",
    });
    expect(netto.get("netto-vin")).toMatchObject({
      totalPrice: 32,
      nonMemberPrice: 39,
      memberRequirement: { label: "Netto+", memberPriceUnparsed: false },
      unitPriceMin: 42.67,
      standardUnit: "l",
    });
  });

  it("keeps the upstream price when the pack size is ambiguous for a unit-price-only member offer", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-kylling",
          title: "Kyllingeoverlår",
          description:
            "300-750 g. Pr. kg max. 96,67. Gælder kun med Netto+ appen. Pr. kg 83,33",
          totalPrice: 29,
          rawQuantity: {
            ...gramQuantity(300),
            sizeTo: 750,
          },
        }),
      ],
      "netto",
    );

    expect(byExtId.get("netto-kylling")).toMatchObject({
      totalPrice: 29,
      nonMemberPrice: null,
      memberRequirement: { label: "Netto+", memberPriceUnparsed: true },
    });
  });

  it("keeps the upstream price and flags the requirement as unparsed when no lower member price can be read safely", async () => {
    const lidl = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-moppeklud",
          title: "VILEDA Moppeklud",
          description: "Pris uden Lidl Plus 69,00 pr. stk.\nMed Lidl Plus Ta’ 2 for 100.-",
          totalPrice: 100,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );
    const meny = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "meny-medlemspris",
          title: "Oksefilet",
          description: "Medlemspris – se prisen i butikken",
          totalPrice: 199,
          rawQuantity: null,
        }),
      ],
      "meny",
    );

    expect(lidl.get("lidl-moppeklud")).toMatchObject({
      totalPrice: 100,
      nonMemberPrice: null,
      memberRequirement: {
        label: "Lidl Plus",
        minBasketSpend: null,
        memberPriceUnparsed: true,
      },
    });
    expect(meny.get("meny-medlemspris")).toMatchObject({
      totalPrice: 199,
      nonMemberPrice: null,
      memberRequirement: { label: "Medlem", memberPriceUnparsed: true },
    });
  });
});

describe("Member pricing review fixes (HTTP API + SQLite seam)", () => {
  it("does not read 'Pr. stk. 5,00 Gælder' as a 5 g pack for a Netto+ piece Offer", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-agurk",
          title: "Agurk",
          description:
            "Pr. stk. 6,00 + PRIS 5:- Pr. stk. 5,00 Gælder kun med Netto+ appen",
          totalPrice: 6,
          rawQuantity: PIECE_QUANTITY,
        }),
      ],
      "netto",
    );

    expect(byExtId.get("netto-agurk")).toMatchObject({
      totalPrice: 5,
      nonMemberPrice: 6,
      memberRequirement: { label: "Netto+", memberPriceUnparsed: false },
      unitPriceMin: 5,
      unitPriceMax: 5,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });
  });

  it("derives the Netto+ member total from the member Unit Price when 'Gælder' follows the non-member Unit Price", async () => {
    const byExtId = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-hakket",
          title: "Hakket svinekød",
          description:
            "500 g. Pr. kg 30,00 Gælder kun med Netto+ appen. Pr. kg 24,00",
          totalPrice: 15,
          rawQuantity: null,
        }),
      ],
      "netto",
    );

    expect(byExtId.get("netto-hakket")).toMatchObject({
      totalPrice: 12,
      nonMemberPrice: 15,
      memberRequirement: { label: "Netto+", memberPriceUnparsed: false },
      unitPriceMin: 24,
      standardUnit: "kg",
    });
  });

  it("aligns the Unit Price with the member price when the piece Offer has no structured quantity", async () => {
    const lidl = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "lidl-agurk",
          title: "Agurk",
          description:
            "Klasse 1. Pr. stk. 8,00 8.- Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
          totalPrice: 8,
          rawQuantity: null,
        }),
      ],
      "lidl",
    );
    const netto = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "netto-agurk",
          title: "Agurk",
          description:
            "Pr. stk. 6,00 + PRIS 5:- Pr. stk. 5,00 Gælder kun med Netto+ appen",
          totalPrice: 6,
          rawQuantity: null,
        }),
      ],
      "netto",
    );

    expect(lidl.get("lidl-agurk")).toMatchObject({
      totalPrice: 6,
      nonMemberPrice: 8,
      unitPriceMin: 6,
      unitPriceMax: 6,
      standardUnit: "stk",
    });
    expect(netto.get("netto-agurk")).toMatchObject({
      totalPrice: 5,
      nonMemberPrice: 6,
      unitPriceMin: 5,
      unitPriceMax: 5,
      standardUnit: "stk",
    });
  });

  it("recognizes chain app Member Requirements at other Chains through the generic fallback", async () => {
    const rema = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "rema-app",
          title: "Kyllingebryst",
          description: "Kun med appen. Pris 10.-",
          totalPrice: 10,
        }),
        makeOffer({
          externalId: "rema-plain",
          title: "Rugbrød",
          description: "Se flere tilbud i appen",
          totalPrice: 15,
        }),
      ],
      "rema-1000",
    );
    const coop = await syncAndFetchOffers(
      [
        makeOffer({
          externalId: "coop-app-price",
          title: "Kaffe",
          description: "Pris med Coop app 20,00. Pris uden app 25,00",
          totalPrice: 25,
        }),
        makeOffer({
          externalId: "coop-app-unreadable",
          title: "Ost",
          description: "Pris med Coop app – se prisen i appen",
          totalPrice: 30,
        }),
      ],
      "365discount",
    );

    expect(rema.get("rema-app")).toMatchObject({
      totalPrice: 10,
      nonMemberPrice: null,
      memberRequirement: {
        label: "App",
        minBasketSpend: null,
        memberPriceUnparsed: false,
      },
    });
    expect(rema.get("rema-plain")).toMatchObject({ memberRequirement: null });
    expect(coop.get("coop-app-price")).toMatchObject({
      totalPrice: 20,
      nonMemberPrice: 25,
      memberRequirement: { label: "Coop app", memberPriceUnparsed: false },
    });
    expect(coop.get("coop-app-unreadable")).toMatchObject({
      totalPrice: 30,
      nonMemberPrice: null,
      memberRequirement: { label: "Coop app", memberPriceUnparsed: true },
    });
  });
});
