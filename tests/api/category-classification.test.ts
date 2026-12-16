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

  it("deduplicates overlapping food + non-food Circular Offers into a non-food Offer when its text has no food Category (#75) and hides it from the grocery default view", async () => {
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
            makeOffer({
              externalId: "nonfood-only-pan",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "Stegepande 28 cm",
              totalPrice: 99,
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

    // Sync 1: only food circular exists -> Offer lands in kolonial-og-konserves
    expect((await appFoodFirst.request("/api/sync", { method: "POST" })).status).toBe(200);
    const beforeNonFoodRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const beforeNonFood = (await beforeNonFoodRes.json()) as OffersResponse;
    expect(beforeNonFood.groups[0]?.categoryId).toBe("kolonial-og-konserves");

    // Sync 2: overlapping non-food circular adds a duplicate box + a non-food-only pan.
    // The box is listed in the Non-food Circular and its text has no food
    // Category, so the merged Offer is non-food (#75).
    includeNonFoodCircular = true;
    expect((await appFoodFirst.request("/api/sync", { method: "POST" })).status).toBe(200);

    const groceryRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=false",
    );
    const groceryBody = (await groceryRes.json()) as OffersResponse;
    expect(groceryBody.groups).toHaveLength(0);

    const visibleRes = await appFoodFirst.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const visibleBody = (await visibleRes.json()) as OffersResponse;
    expect(visibleBody.groups).toHaveLength(2);
    const boxGroup = visibleBody.groups.find((g) => g.bestOffer.title.startsWith("Opbevaringsboks"));
    expect(boxGroup?.categoryId).toBe("nonfood-og-diverse");
    expect(boxGroup?.bestOffer.isNonFood).toBe(true);
    expect(boxGroup?.alternativeOffers).toHaveLength(0);
    const panGroup = visibleBody.groups.find((g) => g.bestOffer.externalId === "nonfood-only-pan");
    expect(panGroup?.categoryId).toBe("nonfood-og-diverse");
    expect(panGroup?.bestOffer.isNonFood).toBe(true);

    // 2. Non-food circular returned FIRST, food circular returned SECOND in the same sync run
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
    const reverseBody = (await (
      await appNonFoodFirst.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    expect(reverseBody.groups).toHaveLength(1);
    expect(reverseBody.groups[0]?.bestOffer.isNonFood).toBe(true);
    expect(reverseBody.meta.totalOffers).toBe(1);
  });

  it("classifies distinct Offers from a non-food Circular by their own food text (#75) or a category_reassignment Alias Rule without hiding food Circular Offers on the same Product", async () => {
    const db = createDatabase(":memory:");
    dbsToClose.push(db);

    let includeNonFoodCircular = false;
    const dataSource: CircularDataSource = {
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
              externalId: "food-coffee-jar",
              circularExternalId: "netto-food-w49",
              chainExternalId: "netto",
              title: "Gevalia Kaffe",
              totalPrice: 39,
            }),
            makeOffer({
              externalId: "food-override-jar",
              circularExternalId: "netto-food-w49",
              chainExternalId: "netto",
              title: "Semper Grød",
              totalPrice: 29,
            }),
          ];
        }
        if (circularExternalId === "netto-nonfood-w49") {
          return [
            makeOffer({
              externalId: "nonfood-coffee-jar",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "Gevalia Kaffe",
              totalPrice: 45,
            }),
            makeOffer({
              externalId: "nonfood-override-jar",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "Semper Grød",
              totalPrice: 35,
            }),
          ];
        }
        return [];
      },
    };

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    // Sync 1: both Products start in non-fallback food Categories
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    const initialOffers = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const coffeeGroup = initialOffers.groups.find((g) =>
      g.bestOffer.externalId === "food-coffee-jar",
    );
    const babyGroup = initialOffers.groups.find((g) =>
      g.bestOffer.externalId === "food-override-jar",
    );
    expect(coffeeGroup?.categoryId).toBe("kaffe-og-te");
    expect(babyGroup?.categoryId).toBe("baby-og-smaaboern");

    // User explicitly locks the baby Product to baby-og-smaaboern via category_reassignment Alias Rule
    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: babyGroup!.productId,
        targetCategoryId: "baby-og-smaaboern",
      }),
    });
    expect(reassignRes.status).toBe(201);

    // Sync 2: non-food Circular arrives containing both titles
    includeNonFoodCircular = true;
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    const visibleOffers = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const coffeeGroupAfter = visibleOffers.groups.find(
      (g) => g.productId === coffeeGroup!.productId,
    );
    expect(coffeeGroupAfter?.categoryId).toBe("kaffe-og-te");
    const coffeeOffers = [
      coffeeGroupAfter!.bestOffer,
      ...coffeeGroupAfter!.alternativeOffers,
    ];
    expect(coffeeOffers).toHaveLength(2);
    const foodCoffeeOffer = coffeeOffers.find((o) => o.externalId === "food-coffee-jar");
    const nonFoodCoffeeOffer = coffeeOffers.find((o) => o.externalId === "nonfood-coffee-jar");
    expect(foodCoffeeOffer?.categoryId).toBe("kaffe-og-te");
    expect(foodCoffeeOffer?.isNonFood).toBe(false);
    // Listed in the Non-food Circular, but its own text places it in kaffe-og-te (#75).
    expect(nonFoodCoffeeOffer?.categoryId).toBe("kaffe-og-te");
    expect(nonFoodCoffeeOffer?.isNonFood).toBe(false);

    const preservedBabyGroup = visibleOffers.groups.find(
      (g) => g.productId === babyGroup!.productId,
    );
    expect(preservedBabyGroup?.categoryId).toBe("baby-og-smaaboern");
    const babyOffers = [
      preservedBabyGroup!.bestOffer,
      ...preservedBabyGroup!.alternativeOffers,
    ];
    expect(babyOffers).toHaveLength(2);
    for (const offer of babyOffers) {
      expect(offer.categoryId).toBe("baby-og-smaaboern");
      expect(offer.isNonFood).toBe(false);
    }

    const productsBody = (await (await app.request("/api/products")).json()) as {
      products: Array<{ id: string; categoryId: string }>;
    };
    expect(
      productsBody.products.find((p) => p.id === coffeeGroup!.productId)?.categoryId,
    ).toBe("kaffe-og-te");
    expect(
      productsBody.products.find((p) => p.id === babyGroup!.productId)?.categoryId,
    ).toBe("baby-og-smaaboern");
  });

  it("allows isNonFood fuzzy matching against an existing slightly differently titled food Product without creating a duplicate Product or hiding the food Offer", async () => {
    const db = createDatabase(":memory:");
    dbsToClose.push(db);

    let includeNonFoodCircular = false;
    const dataSource: CircularDataSource = {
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
              externalId: "food-bki",
              circularExternalId: "netto-food-w49",
              chainExternalId: "netto",
              title: "BKI Kaffe Classic",
              totalPrice: 39,
            }),
          ];
        }
        if (circularExternalId === "netto-nonfood-w49") {
          return [
            makeOffer({
              externalId: "nonfood-bki",
              circularExternalId: "netto-nonfood-w49",
              chainExternalId: "netto",
              title: "BKI Kaffe Classic Mellemristet",
              totalPrice: 45,
            }),
          ];
        }
        return [];
      },
    };

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    // Sync 1: food circular creates Product in kaffe-og-te
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    const initialOffers = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    expect(initialOffers.groups).toHaveLength(1);
    expect(initialOffers.groups[0]?.categoryId).toBe("kaffe-og-te");

    // Sync 2: non-food circular with slightly different title fuzzy-matches the existing Product
    includeNonFoodCircular = true;
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    const groceryRes = await app.request(
      "/api/offers?window=current&includeNonFood=false",
    );
    const groceryBody = (await groceryRes.json()) as OffersResponse;
    expect(groceryBody.groups).toHaveLength(1);
    expect(groceryBody.groups[0]?.bestOffer.externalId).toBe("food-bki");

    const visibleRes = await app.request(
      "/api/offers?window=current&includeNonFood=true",
    );
    const visibleBody = (await visibleRes.json()) as OffersResponse;
    expect(visibleBody.groups).toHaveLength(1);
    expect(visibleBody.groups[0]?.categoryId).toBe("kaffe-og-te");

    const syncedOffers = [
      visibleBody.groups[0]!.bestOffer,
      ...visibleBody.groups[0]!.alternativeOffers,
    ];
    expect(syncedOffers).toHaveLength(2);
    const foodBki = syncedOffers.find((o) => o.externalId === "food-bki");
    const nonFoodBki = syncedOffers.find((o) => o.externalId === "nonfood-bki");
    expect(foodBki?.categoryId).toBe("kaffe-og-te");
    expect(foodBki?.isNonFood).toBe(false);
    // Listed in the Non-food Circular, but its own text places it in kaffe-og-te (#75).
    expect(nonFoodBki?.categoryId).toBe("kaffe-og-te");
    expect(nonFoodBki?.isNonFood).toBe(false);

    const productsBody = (await (await app.request("/api/products")).json()) as {
      products: Array<{ id: string; categoryId: string }>;
    };
    expect(productsBody.products).toHaveLength(1);
    expect(productsBody.products[0]?.categoryId).toBe("kaffe-og-te");
  });

  it("prevents false-positive category regressions on compound words, tea, porter, mysli, baguette, smoothies, Nemt & Grønt glaze, and cosmetics brushes (#59)", async () => {
    const body = await syncAndFetchOffers(
      {
        meny: [makeCircular("meny", "meny-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
      },
      {
        "meny-w49": [
          makeOffer({
            externalId: "julefrokost",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "JULEFROKOST",
            description: "Marinerede sild med karrysalat, stegt fiskefilet og ribbenssteg med rødkål.",
            totalPrice: 159.95,
          }),
          makeOffer({
            externalId: "limfjordsporter",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "LIMFJORDSPORTER",
            description: "Mørk porter med noter af lakrids og chokolade.",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "pukka-te",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "PUKKA ØKOLOGISK TE",
            description: "Urtete med noter af lakrids og pebermynte.",
            totalPrice: 28,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "crownfield-mysli",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CROWNFIELD Mysli",
            description: "Sprød mysli med nødder og chokolade.",
            totalPrice: 22,
          }),
          makeOffer({
            externalId: "lupilu-smoothie",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "LUPILU Økologisk grøntsags- eller frugtsmoothie",
            totalPrice: 8,
          }),
          makeOffer({
            externalId: "cien-kosmetiksaet",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CIEN Kosmetiksæt",
            description: "8 dele. 6 kosmetikbørster og -pensler og 2 svampe.",
            totalPrice: 59,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "irma-baguette",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Irma økologisk surdejsbaguette",
            description: "Frost.",
            totalPrice: 15,
          }),
        ],
        "rema-w49": [
          makeOffer({
            externalId: "nemt-groent-balsamico",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Nemt & Grønt Balsamico glace",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "frilandsgris-skinkeculotte",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "REMA 1000 Frilandsgris Skinkeculotte med tomat & ramsløg eller nakkefilet",
            totalPrice: 49,
          }),
        ],
      },
    );

    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [o.externalId, o]),
    );

    expect(byExtId.get("julefrokost")?.categoryId).toBe("paalaeg-og-koel");
    expect(byExtId.get("limfjordsporter")?.categoryId).toBe("oel-vin-og-spiritus");
    expect(byExtId.get("pukka-te")?.categoryId).toBe("kaffe-og-te");
    expect(byExtId.get("crownfield-mysli")?.categoryId).toBe("morgenmad");
    expect(byExtId.get("lupilu-smoothie")?.categoryId).toBe("drikkevarer");
    expect(byExtId.get("cien-kosmetiksaet")?.categoryId).toBe("nonfood-og-diverse");
    expect(byExtId.get("irma-baguette")?.categoryId).toBe("broed-og-bagvaerk");
    expect(byExtId.get("nemt-groent-balsamico")?.categoryId).toBe("kolonial-og-konserves");
    expect(byExtId.get("frilandsgris-skinkeculotte")?.categoryId).toBe("koed-og-fjerkrae");
  });

  it("classifies mixed-circular non-food items (candles, plants, gift wrap, calendars, tools, electronics, apparel, craft sets) into nonfood-og-diverse (#59)", async () => {
    const body = await syncAndFetchOffers(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        meny: [makeCircular("meny", "meny-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({
            externalId: "crelando-paper",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CRELANDO Farvet papir eller karton",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "esmara-cardigan",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "ESMARA Grovstrikket cardigan",
            totalPrice: 99,
          }),
          makeOffer({
            externalId: "hyacinter-lidl",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Hyacinter i kurv",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "julekaktus-lidl",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Tofarvet julekaktus",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "3m-gaffatape",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "3M Gaffatape i neon",
            totalPrice: 15,
          }),
          makeOffer({
            externalId: "tronic-batterier",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "TRONIC Knapcellebatterier",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "philips-toaster",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Philips Toaster",
            totalPrice: 179,
          }),
        ],
        "meny-w49": [
          makeOffer({
            externalId: "asp-stagelys",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "ASP-HOLMBLAD STAGELYS",
            description: "Råhvid eller Grøn. 2,1x25,5 cm. Stk. pris 6,24.",
            totalPrice: 24.95,
          }),
          makeOffer({
            externalId: "gavebaand-meny",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "GAVEPAPIR, GAVEMÆRKER ELLER GAVEBÅND",
            totalPrice: 30,
          }),
        ],
        "rema-w49": [
          makeOffer({
            externalId: "laklys-vase",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Laklys, lysestager eller vase",
            totalPrice: 29,
          }),
          makeOffer({
            externalId: "kalender-2027",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Bog, spil eller 2027 kalender",
            totalPrice: 49,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "massagepistol-365",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Massagepistol",
            totalPrice: 49,
          }),
          makeOffer({
            externalId: "garnmarked-365",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Garnmarked",
            totalPrice: 10,
          }),
        ],
      },
    );

    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [o.externalId, o]),
    );

    for (const id of [
      "crelando-paper",
      "esmara-cardigan",
      "hyacinter-lidl",
      "julekaktus-lidl",
      "3m-gaffatape",
      "tronic-batterier",
      "philips-toaster",
      "asp-stagelys",
      "gavebaand-meny",
      "laklys-vase",
      "kalender-2027",
      "massagepistol-365",
      "garnmarked-365",
    ]) {
      expect(byExtId.get(id)?.categoryId, `expected ${id} to be nonfood-og-diverse`).toBe("nonfood-og-diverse");
    }
  });

  it("classifies remaining wines, craft beers, spirits, household consumables, pet food, and personal care items out of kolonial-og-konserves (#59)", async () => {
    const body = await syncAndFetchOffers(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        meny: [makeCircular("meny", "meny-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({
            externalId: "lugana-wine",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Ca' del Lago Lugana",
            description: "12,5 % alc. 75 cl.",
            totalPrice: 69,
          }),
          makeOffer({
            externalId: "chateauneuf-spaces",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Chateauneuf du Pape",
            totalPrice: 179,
          }),
          makeOffer({
            externalId: "pistacielikoer",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "DELUXE Pistacielikør",
            totalPrice: 65,
          }),
          makeOffer({
            externalId: "hundefuldfoder",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "MAX'S WORLD Hundefuldfoder",
            totalPrice: 7,
          }),
        ],
        "meny-w49": [
          makeOffer({
            externalId: "grimbergen-1664",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "GRIMBERGEN ELLER 1664",
            totalPrice: 69,
          }),
          makeOffer({
            externalId: "leffe-hoegaarden",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "LEFFE ELLER HOEGAARDEN",
            totalPrice: 27,
          }),
          makeOffer({
            externalId: "tawny-port",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "PORTO VALDOURO 10 YEARS OLD PORT",
            totalPrice: 99.95,
          }),
          makeOffer({
            externalId: "middagsservietter",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "ASP-HOLMBLAD MIDDAGSSERVIETTER",
            totalPrice: 20,
          }),
        ],
        "rema-w49": [
          makeOffer({
            externalId: "linieaquavit",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Norsk Linieaquavit",
            totalPrice: 99,
          }),
          makeOffer({
            externalId: "rema-batterier",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "REMA 1000 Batterier",
            totalPrice: 20,
          }),
          makeOffer({
            externalId: "libresse-tena",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Libresse hygiejnebind, trusseindlæg eller Tena discreet",
            totalPrice: 30,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "klorin-cillit",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Klorin eller Cillit Bang rengøringsmiddel",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "livol-vitaminer",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Livol vitaminer",
            totalPrice: 79,
          }),
          makeOffer({
            externalId: "neutral-pleje",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Neutral krops- eller hårpleje",
            totalPrice: 20,
          }),
        ],
      },
    );

    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [o.externalId, o]),
    );

    for (const id of [
      "lugana-wine",
      "chateauneuf-spaces",
      "pistacielikoer",
      "grimbergen-1664",
      "leffe-hoegaarden",
      "tawny-port",
      "linieaquavit",
    ]) {
      expect(byExtId.get(id)?.categoryId, `expected ${id} to be oel-vin-og-spiritus`).toBe("oel-vin-og-spiritus");
    }

    for (const id of [
      "hundefuldfoder",
      "middagsservietter",
      "rema-batterier",
      "klorin-cillit",
    ]) {
      expect(byExtId.get(id)?.categoryId, `expected ${id} to be husholdning`).toBe("husholdning");
    }

    for (const id of [
      "libresse-tena",
      "livol-vitaminer",
      "neutral-pleje",
    ]) {
      expect(byExtId.get(id)?.categoryId, `expected ${id} to be personlig-pleje`).toBe("personlig-pleje");
    }
  });

  it("classifies Danish produce, meat, fish, deli, bakery, candy/biscuit, dairy, frozen, beverage, coffee, and baby items out of kolonial-og-konserves (#59)", async () => {
    const body = await syncAndFetchOffers(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        meny: [makeCircular("meny", "meny-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({ externalId: "stilktomater", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "Stilktomater", totalPrice: 10 }),
          makeOffer({ externalId: "kiwier", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "Kiwier", totalPrice: 15 }),
          makeOffer({ externalId: "berberiandebryst", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "Berberiandebryst", totalPrice: 29 }),
          makeOffer({ externalId: "torskefilet", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "HAVBLÅ Torskefilet", totalPrice: 29 }),
          makeOffer({ externalId: "juleskum", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "CLOETTA Juleskum", totalPrice: 29 }),
          makeOffer({ externalId: "gelatelli", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "GELATELLI Is i bæger", totalPrice: 35 }),
          makeOffer({ externalId: "instantkaffe", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "BELLAROM Instantkaffe", totalPrice: 39 }),
        ],
        "netto-w49": [
          makeOffer({ externalId: "laksestykke", circularExternalId: "netto-w49", chainExternalId: "netto", title: "Netto fersk laksestykke", totalPrice: 89 }),
          makeOffer({ externalId: "flodekartofler", circularExternalId: "netto-w49", chainExternalId: "netto", title: "Peka flødekartofler", totalPrice: 20 }),
          makeOffer({ externalId: "kanelsnurrer", circularExternalId: "netto-w49", chainExternalId: "netto", title: "Salling princip kardemomme- eller kanelsnurrer", totalPrice: 35 }),
          makeOffer({ externalId: "rugkiks", circularExternalId: "netto-w49", chainExternalId: "netto", title: "Løgismose rugkiks", totalPrice: 30 }),
          makeOffer({ externalId: "helbonner", circularExternalId: "netto-w49", chainExternalId: "netto", title: "Copenhagen Roaster helbønner", totalPrice: 99 }),
        ],
        "meny-w49": [
          makeOffer({ externalId: "aspargeskartofler", circularExternalId: "meny-w49", chainExternalId: "meny", title: "OMHU DANSKE ASPARGESKARTOFLER ELLER BABYKARTOFLER", totalPrice: 15 }),
          makeOffer({ externalId: "juleskinke", circularExternalId: "meny-w49", chainExternalId: "meny", title: "JULESKINKE", totalPrice: 44.95 }),
          makeOffer({ externalId: "ribena", circularExternalId: "meny-w49", chainExternalId: "meny", title: "RIBENA", totalPrice: 25 }),
        ],
        "rema-w49": [
          makeOffer({ externalId: "kalveculotte", circularExternalId: "rema-w49", chainExternalId: "rema-1000", title: "Kalveculotte", totalPrice: 69.95 }),
          makeOffer({ externalId: "cremefine", circularExternalId: "rema-w49", chainExternalId: "rema-1000", title: "Cremefine Madlavning eller piskning", totalPrice: 9 }),
          makeOffer({ externalId: "blue-keld", circularExternalId: "rema-w49", chainExternalId: "rema-1000", title: "Blue Keld", totalPrice: 10 }),
        ],
        "365-w49": [
          makeOffer({ externalId: "semper-grod", circularExternalId: "365-w49", chainExternalId: "365discount", title: "Semper to go grød", totalPrice: 7.5 }),
        ],
      },
    );

    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [o.externalId, o]),
    );

    expect(byExtId.get("stilktomater")?.categoryId).toBe("frugt-og-groent");
    expect(byExtId.get("kiwier")?.categoryId).toBe("frugt-og-groent");
    expect(byExtId.get("aspargeskartofler")?.categoryId).toBe("frugt-og-groent");
    expect(byExtId.get("berberiandebryst")?.categoryId).toBe("koed-og-fjerkrae");
    expect(byExtId.get("kalveculotte")?.categoryId).toBe("koed-og-fjerkrae");
    expect(byExtId.get("torskefilet")?.categoryId).toBe("fisk-og-skaldyr");
    expect(byExtId.get("laksestykke")?.categoryId).toBe("fisk-og-skaldyr");
    expect(byExtId.get("flodekartofler")?.categoryId).toBe("paalaeg-og-koel");
    expect(byExtId.get("juleskinke")?.categoryId).toBe("paalaeg-og-koel");
    expect(byExtId.get("kanelsnurrer")?.categoryId).toBe("broed-og-bagvaerk");
    expect(byExtId.get("juleskum")?.categoryId).toBe("slik-og-snacks");
    expect(byExtId.get("rugkiks")?.categoryId).toBe("slik-og-snacks");
    expect(byExtId.get("cremefine")?.categoryId).toBe("maelk-og-mejeri");
    expect(byExtId.get("gelatelli")?.categoryId).toBe("frost");
    expect(byExtId.get("ribena")?.categoryId).toBe("drikkevarer");
    expect(byExtId.get("blue-keld")?.categoryId).toBe("drikkevarer");
    expect(byExtId.get("instantkaffe")?.categoryId).toBe("kaffe-og-te");
    expect(byExtId.get("helbonner")?.categoryId).toBe("kaffe-og-te");
    expect(byExtId.get("semper-grod")?.categoryId).toBe("baby-og-smaaboern");
  });

  it("classifies remaining Danish compounds (jubilæumshvedemel, julesylte, blomsterhonning, æblejuice, rainforestbanan), specialty cheeses, To Øl, Corona, Corny, and Cien non-food (#59)", async () => {
    const body = await syncAndFetchOffers(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        meny: [makeCircular("meny", "meny-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({ externalId: "jubilaeumshvedemel", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "VALSEMØLLEN Jubilæumshvedemel", totalPrice: 12 }),
          makeOffer({ externalId: "julesylte", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "STRYHN'S Julesylte", totalPrice: 24 }),
          makeOffer({ externalId: "rainforestbanan", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "Rainforestbanan", totalPrice: 2 }),
          makeOffer({ externalId: "cien-vaegt", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "CIEN Kropsanalysevægt", totalPrice: 99 }),
          makeOffer({ externalId: "mozzarellakugler", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "MILBONA Mozzarellakugler", totalPrice: 25 }),
          makeOffer({ externalId: "manukahonning", circularExternalId: "lidl-w49", chainExternalId: "lidl", title: "DELUXE Manukahonning", totalPrice: 129 }),
        ],
        "netto-w49": [
          makeOffer({ externalId: "aeblejuice", circularExternalId: "netto-w49", chainExternalId: "netto", title: "ØGO økologisk æblejuice", totalPrice: 12 }),
          makeOffer({ externalId: "to-oel-julesovs", circularExternalId: "netto-w49", chainExternalId: "netto", title: "To øl julesovs", description: "44 cl. + pant. Pr. liter 27,27", totalPrice: 12 }),
          makeOffer({ externalId: "gouda-netto", circularExternalId: "netto-w49", chainExternalId: "netto", title: "La Campagna gouda", totalPrice: 30 }),
        ],
        "meny-w49": [
          makeOffer({ externalId: "corona-meny", circularExternalId: "meny-w49", chainExternalId: "meny", title: "CORONA", totalPrice: 10 }),
          makeOffer({ externalId: "burrata-meny", circularExternalId: "meny-w49", chainExternalId: "meny", title: "OMHU BURRATA", totalPrice: 20 }),
          makeOffer({ externalId: "julelys-meny", circularExternalId: "meny-w49", chainExternalId: "meny", title: "SELVSLUKKENDE JULELYS", totalPrice: 19.95 }),
        ],
        "rema-w49": [
          makeOffer({ externalId: "kanelsnegl-rema", circularExternalId: "rema-w49", chainExternalId: "rema-1000", title: "Kanelsnegl eller Wienerjulebolle", totalPrice: 20 }),
          makeOffer({ externalId: "mikrotabs-rema", circularExternalId: "rema-w49", chainExternalId: "rema-1000", title: "REMA 1000 Mikrotabs maskinopvask", totalPrice: 20 }),
        ],
        "365-w49": [
          makeOffer({ externalId: "corny-365", circularExternalId: "365-w49", chainExternalId: "365discount", title: "Corny Big müslibar", totalPrice: 7.5 }),
          makeOffer({ externalId: "kiksemarked-365", circularExternalId: "365-w49", chainExternalId: "365discount", title: "Coop kiksemarked", totalPrice: 14 }),
        ],
      },
    );

    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [o.externalId, o]),
    );

    expect(byExtId.get("jubilaeumshvedemel")?.categoryId).toBe("broed-og-bagvaerk");
    expect(byExtId.get("kanelsnegl-rema")?.categoryId).toBe("broed-og-bagvaerk");
    expect(byExtId.get("julesylte")?.categoryId).toBe("paalaeg-og-koel");
    expect(byExtId.get("rainforestbanan")?.categoryId).toBe("frugt-og-groent");
    expect(byExtId.get("aeblejuice")?.categoryId).toBe("drikkevarer");
    expect(byExtId.get("to-oel-julesovs")?.categoryId).toBe("oel-vin-og-spiritus");
    expect(byExtId.get("corona-meny")?.categoryId).toBe("oel-vin-og-spiritus");
    expect(byExtId.get("mozzarellakugler")?.categoryId).toBe("ost");
    expect(byExtId.get("gouda-netto")?.categoryId).toBe("ost");
    expect(byExtId.get("burrata-meny")?.categoryId).toBe("ost");
    expect(byExtId.get("manukahonning")?.categoryId).toBe("morgenmad");
    expect(byExtId.get("corny-365")?.categoryId).toBe("morgenmad");
    expect(byExtId.get("kiksemarked-365")?.categoryId).toBe("slik-og-snacks");
    expect(byExtId.get("mikrotabs-rema")?.categoryId).toBe("husholdning");
    expect(byExtId.get("cien-vaegt")?.categoryId).toBe("nonfood-og-diverse");
    expect(byExtId.get("julelys-meny")?.categoryId).toBe("nonfood-og-diverse");
  });
});
