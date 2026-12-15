import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OffersResponse } from "../../src/shared/types.js";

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

function makeCircular(
  chainExternalId: string,
  externalId: string,
  isNonFood = false,
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label: isNonFood ? `${chainExternalId} Nonfood` : `${chainExternalId} Uge 49`,
    ...VALID_WINDOW,
    isNonFood,
    offerCount: 1,
    rawSnapshot: { id: externalId },
  };
}

function makeOffer(
  overrides: Partial<ExternalOffer> & {
    externalId: string;
    circularExternalId: string;
    chainExternalId: string;
    title: string;
  },
): ExternalOffer {
  return {
    source: "fake",
    description: null,
    totalPrice: 50,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...VALID_WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: overrides.externalId },
    ...overrides,
  };
}

async function syncAndFetchOffers(
  circularsByChain: Record<string, ExternalCircular[]>,
  offersByCircular: Record<string, ExternalOffer[]>,
  query = "/api/offers?window=current&includeNonFood=true",
) {
  const db = createDatabase(":memory:");
  try {
    const app = createApp({
      db,
      dataSource: createFakeDataSource(circularsByChain, offersByCircular),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const offersRes = await app.request(query);
    expect(offersRes.status).toBe(200);
    return (await offersRes.json()) as OffersResponse;
  } finally {
    db.close();
  }
}

describe("Offer Category classification & isNonFood precedence (#56)", () => {
  const dbsToClose: Array<ReturnType<typeof createDatabase>> = [];

  afterEach(() => {
    while (dbsToClose.length > 0) {
      dbsToClose.pop()?.close();
    }
  });

  it("evaluates title first so wine/meat descriptions with 'Baby Grange', 'saftig', or fruit notes never override the title Category", async () => {
    const body = await syncAndFetchOffers(
      {
        meny: [makeCircular("meny", "meny-w49")],
      },
      {
        "meny-w49": [
          makeOffer({
            externalId: "wine-baby-grange",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Penfolds Bin 28 Vin",
            description:
              "Kaldes ofte Baby Grange. Saftig og fyldig smag med noter af brombær, hindbær, jordbær, æble og citron.",
            totalPrice: 149,
          }),
          makeOffer({
            externalId: "meat-saftig",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Mør Bøf",
            description:
              "Saftig og mør bøf, lækker med æble, citron, appelsin og peberfrugt.",
            totalPrice: 129,
          }),
          makeOffer({
            externalId: "fallback-to-description",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Ugens udvalgte flaske",
            description: "Spansk rødvin fra Rioja.",
            totalPrice: 79,
          }),
        ],
      },
    );

    const offers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    expect(
      offers.find((o) => o.externalId === "wine-baby-grange")?.categoryId,
    ).toBe("oel-vin-og-spiritus");
    expect(
      offers.find((o) => o.externalId === "meat-saftig")?.categoryId,
    ).toBe("koed-og-fjerkrae");
    expect(
      offers.find((o) => o.externalId === "fallback-to-description")
        ?.categoryId,
    ).toBe("oel-vin-og-spiritus");
  });

  it("classifies Danish compound words by word boundaries and compound-word heads without substring collisions", async () => {
    const body = await syncAndFetchOffers(
      {
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
      },
      {
        "rema-w49": [
          makeOffer({
            externalId: "comp-flaeskestegssauce",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Jensens Flæskestegssauce",
            totalPrice: 15,
          }),
          makeOffer({
            externalId: "comp-koedboller",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Hjemmelavede Kødboller",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "comp-smoerrebroedssandwich",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Smørrebrødssandwich",
            totalPrice: 29,
          }),
          makeOffer({
            externalId: "comp-pastasauce",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Barilla Pastasauce",
            totalPrice: 18,
          }),
          makeOffer({
            externalId: "comp-isterningeform",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Isterningeform",
            description: "Til vand, juice eller saft.",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "comp-lakrids-stout",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Lakrids Stout",
            totalPrice: 24,
          }),
          makeOffer({
            externalId: "comp-risengroed",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Risengrød",
            totalPrice: 16,
          }),
        ],
      },
    );

    const offers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    expect(
      offers.find((o) => o.externalId === "comp-flaeskestegssauce")?.categoryId,
    ).toBe("kolonial-og-konserves");
    expect(
      offers.find((o) => o.externalId === "comp-koedboller")?.categoryId,
    ).toBe("koed-og-fjerkrae");
    const sandwich = offers.find(
      (o) => o.externalId === "comp-smoerrebroedssandwich",
    );
    expect(sandwich?.categoryId).not.toBe("smoer-og-blandingsprodukter");
    expect(["paalaeg-og-koel", "broed-og-bagvaerk"]).toContain(
      sandwich?.categoryId,
    );
    expect(
      offers.find((o) => o.externalId === "comp-pastasauce")?.categoryId,
    ).toBe("kolonial-og-konserves");
    const iceTray = offers.find(
      (o) => o.externalId === "comp-isterningeform",
    );
    expect(iceTray?.categoryId).toBe("nonfood-og-diverse");
    expect(iceTray?.isNonFood).toBe(true);
    expect(
      offers.find((o) => o.externalId === "comp-lakrids-stout")?.categoryId,
    ).toBe("oel-vin-og-spiritus");
    const risengroed = offers.find((o) => o.externalId === "comp-risengroed");
    expect(risengroed?.categoryId).not.toBe("baby-og-smaaboern");
    expect(["maelk-og-mejeri", "paalaeg-og-koel"]).toContain(
      risengroed?.categoryId,
    );
  });

  it("classifies short-root Danish food compounds (skiveost, ostehaps, rødløg, grahamsmel) into their true Categories without false-positive suffix matches", async () => {
    const body = await syncAndFetchOffers(
      {
        netto: [makeCircular("netto", "netto-w49")],
      },
      {
        "netto-w49": [
          makeOffer({
            externalId: "short-skiveost",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Skiveost 45+",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "short-ostehaps",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Ostehaps",
            totalPrice: 18,
          }),
          makeOffer({
            externalId: "short-roedloeg",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Danske Rødløg",
            totalPrice: 10,
          }),
          makeOffer({
            externalId: "short-grahamsmel",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Økologisk Grahamsmel",
            totalPrice: 14,
          }),
          makeOffer({
            externalId: "guard-aeblemost",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Æblemost",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "guard-gammel-dansk",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Gammel Dansk",
            totalPrice: 99,
          }),
        ],
      },
    );

    const offers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    expect(
      offers.find((o) => o.externalId === "short-skiveost")?.categoryId,
    ).toBe("ost");
    expect(
      offers.find((o) => o.externalId === "short-ostehaps")?.categoryId,
    ).toBe("ost");
    expect(
      offers.find((o) => o.externalId === "short-roedloeg")?.categoryId,
    ).toBe("frugt-og-groent");
    expect(
      offers.find((o) => o.externalId === "short-grahamsmel")?.categoryId,
    ).toBe("broed-og-bagvaerk");
    expect(
      offers.find((o) => o.externalId === "guard-aeblemost")?.categoryId,
    ).toBe("drikkevarer");
    expect(
      offers.find((o) => o.externalId === "guard-gammel-dansk")?.categoryId,
    ).toBe("oel-vin-og-spiritus");
  });

  it("classifies wines/spirits by grape or appellation into oel-vin-og-spiritus and non-food items in food Circulars into nonfood-og-diverse", async () => {
    const db = createDatabase(":memory:");
    dbsToClose.push(db);

    const wineTitles = [
      "Apothic Zinfandel",
      "Kendall-Jackson Chardonnay",
      "Manduria Primitivo",
      "Valpolicella Ripasso",
      "Freixenet Cava",
      "Arthur Metz Crémant d'Alsace",
      "Piemonte Barbera",
      "Marqués de Cáceres Reserva",
      "Aalborg Jubilæums Aquavit",
    ];
    const nonFoodTitles = [
      "LEGO City Brandbil",
      "Hjemmesko i uld",
      "Viskestykker 3-pak",
      "Strikkegarn i bomuld",
      "Orkidé i potte",
    ];

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          lidl: [makeCircular("lidl", "lidl-food-w49", false)],
        },
        {
          "lidl-food-w49": [
            ...wineTitles.map((title, idx) =>
              makeOffer({
                externalId: `wine-${idx}`,
                circularExternalId: "lidl-food-w49",
                chainExternalId: "lidl",
                title,
                totalPrice: 79,
              }),
            ),
            ...nonFoodTitles.map((title, idx) =>
              makeOffer({
                externalId: `nonfood-${idx}`,
                circularExternalId: "lidl-food-w49",
                chainExternalId: "lidl",
                title,
                totalPrice: 49,
              }),
            ),
          ],
        },
      ),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const allRes = await app.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const allBody = (await allRes.json()) as OffersResponse;
    const allOffers = allBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    for (let idx = 0; idx < wineTitles.length; idx += 1) {
      const offer = allOffers.find((o) => o.externalId === `wine-${idx}`);
      expect(offer?.categoryId, wineTitles[idx]).toBe("oel-vin-og-spiritus");
      expect(offer?.isNonFood, wineTitles[idx]).toBe(false);
    }

    for (let idx = 0; idx < nonFoodTitles.length; idx += 1) {
      const offer = allOffers.find((o) => o.externalId === `nonfood-${idx}`);
      expect(offer?.categoryId, nonFoodTitles[idx]).toBe("nonfood-og-diverse");
      expect(offer?.isNonFood, nonFoodTitles[idx]).toBe(true);
    }

    const foodOnlyRes = await app.request(
      "/api/offers?window=current&includeNonFood=false",
    );
    const foodOnlyBody = (await foodOnlyRes.json()) as OffersResponse;
    expect(foodOnlyBody.meta.totalOffers).toBe(wineTitles.length);
  });

  it("enforces isNonFood precedence on Products and Offers regardless of food vs non-food Circular sync order", async () => {
    // 1. Food circular synced FIRST across two sequential syncs, then non-food circular synced SECOND
    const dbFoodFirst = createDatabase(":memory:");
    dbsToClose.push(dbFoodFirst);

    let includeNonFoodCircular = false;
    const foodFirstDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds) {
        if (!chainExternalIds.includes("netto")) {
          return [];
        }
        const list = [makeCircular("netto", "netto-food-w49", false)];
        if (includeNonFoodCircular) {
          list.push(makeCircular("netto", "netto-nonfood-w49", true));
        }
        return list;
      },
      async fetchOffers(circularExternalId) {
        if (circularExternalId === "netto-food-w49") {
          return [
            makeOffer({
              externalId: "food-dup-box",
              circularExternalId: "netto-food-w49",
              chainExternalId: "netto",
              title: "Opbevaringsboks 5 liter",
              totalPrice: 39,
            }),
          ];
        }
        if (circularExternalId === "netto-nonfood-w49") {
          return [
            makeOffer({
              externalId: "nonfood-dup-box",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "Opbevaringsboks 5 liter",
              totalPrice: 39,
            }),
          ];
        }
        return [];
      },
    };

    const appFoodFirst = createApp({
      db: dbFoodFirst,
      dataSource: foodFirstDataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    // Sync 1: only food circular exists -> item initially lands in kolonial-og-konserves
    expect((await appFoodFirst.request("/api/sync", { method: "POST" })).status).toBe(200);
    const beforeNonFoodRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const beforeNonFood = (await beforeNonFoodRes.json()) as OffersResponse;
    expect(beforeNonFood.groups[0]?.categoryId).toBe("kolonial-og-konserves");

    // Sync 2: non-food circular containing the same item is now synced
    includeNonFoodCircular = true;
    expect((await appFoodFirst.request("/api/sync", { method: "POST" })).status).toBe(200);

    const hiddenRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=false",
    );
    const hiddenBody = (await hiddenRes.json()) as OffersResponse;
    expect(hiddenBody.groups).toHaveLength(0);

    const visibleRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const visibleBody = (await visibleRes.json()) as OffersResponse;
    expect(visibleBody.groups).toHaveLength(1);
    expect(visibleBody.groups[0]?.categoryId).toBe("nonfood-og-diverse");
    const syncedOffers = visibleBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(syncedOffers).toHaveLength(2);
    for (const offer of syncedOffers) {
      expect(offer.categoryId).toBe("nonfood-og-diverse");
      expect(offer.isNonFood).toBe(true);
    }

    const productsRes = await appFoodFirst.request("/api/products");
    const productsBody = (await productsRes.json()) as {
      products: Array<{ categoryId: string }>;
    };
    expect(productsBody.products[0]?.categoryId).toBe("nonfood-og-diverse");

    // 2. Non-food circular synced FIRST, food circular synced SECOND in the same sync run
    const dbNonFoodFirst = createDatabase(":memory:");
    dbsToClose.push(dbNonFoodFirst);

    const appNonFoodFirst = createApp({
      db: dbNonFoodFirst,
      dataSource: createFakeDataSource(
        {
          netto: [
            makeCircular("netto", "netto-nonfood-w49", true),
            makeCircular("netto", "netto-food-w49", false),
          ],
        },
        {
          "netto-nonfood-w49": [
            makeOffer({
              externalId: "nonfood-dup-box",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "Opbevaringsboks 5 liter",
              totalPrice: 39,
            }),
          ],
          "netto-food-w49": [
            makeOffer({
              externalId: "food-dup-box",
              circularExternalId: "netto-food-w49",
              chainExternalId: "netto",
              title: "Opbevaringsboks 5 liter",
              totalPrice: 39,
            }),
          ],
        },
      ),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    expect((await appNonFoodFirst.request("/api/sync", { method: "POST" })).status).toBe(200);
    const reverseHiddenBody = (await (
      await appNonFoodFirst.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    expect(reverseHiddenBody.groups).toHaveLength(0);

    const reverseVisibleBody = (await (
      await appNonFoodFirst.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    expect(reverseVisibleBody.groups).toHaveLength(1);
    expect(reverseVisibleBody.groups[0]?.categoryId).toBe("nonfood-og-diverse");
  });
});
