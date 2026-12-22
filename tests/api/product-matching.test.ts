import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OffersResponse,
  ProductPriceHistoryResponse,
} from "../../src/shared/types.js";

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
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label: `${chainExternalId} Uge 49`,
    ...VALID_WINDOW,
    isNonFood: false,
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
    totalPrice: 20,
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

describe("Canonical Product matching, Brand guards, and over-merge protection (#57)", () => {
  const dbsToClose: Array<ReturnType<typeof createDatabase>> = [];

  afterEach(() => {
    while (dbsToClose.length > 0) {
      dbsToClose.pop()?.close();
    }
  });

  async function syncFixture(
    circularsByChain: Record<string, ExternalCircular[]>,
    offersByCircular: Record<string, ExternalOffer[]>,
  ) {
    const db = createDatabase(":memory:");
    dbsToClose.push(db);
    const app = createApp({
      db,
      dataSource: createFakeDataSource(circularsByChain, offersByCircular),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    return app;
  }

  it("matches 'X eller Y' alternative titles and Jensens / Jensens Køkken Brand aliases into the same canonical Product across Chains", async () => {
    const app = await syncFixture(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        netto: [makeCircular("netto", "netto-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({
            externalId: "lidl-jensens-sauce",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "JENSENS Ande- eller flæskestegssauce",
            description: "400 ml",
            totalPrice: 12,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "365-jensens-sauce",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Jensens Køkken flæskestegs- eller andesauce",
            description: "400 ml",
            totalPrice: 10,
          }),
        ],
        "rema-w49": [
          makeOffer({
            externalId: "rema-soda-combo",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Pepsi Max eller Faxe Kondi",
            description: "24 x 33 cl",
            totalPrice: 65,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "netto-soda-combo",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Faxe Kondi eller Pepsi Max",
            description: "24 x 33 cl",
            totalPrice: 69,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=false");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;

    expect(body.groups).toHaveLength(2);

    const sauceGroup = body.groups.find(
      (g) => g.categoryId === "kolonial-og-konserves",
    );
    expect(sauceGroup).toBeDefined();
    expect(sauceGroup?.brand).toBe("Jensens Køkken");
    expect(sauceGroup?.offerCount).toBe(2);
    expect(sauceGroup?.chainCount).toBe(2);
    expect(sauceGroup?.bestOffer.chainId).toBe("365discount");
    expect(sauceGroup?.alternativeOffers.map((o) => o.chainId)).toEqual(["lidl"]);

    // Each alternative is its own Product (ADR-0010): both Chains' sauces
    // link to the same Jensens Køkken andesauce and flæskestegssauce.
    expect(
      sauceGroup!.bestOffer.products.map((p) => p.name.toLowerCase()).sort(),
    ).toEqual(["jensens køkken andesauce", "jensens køkken flæskestegssauce"]);
    for (const product of sauceGroup!.bestOffer.products) {
      const sauceHistoryRes = await app.request(
        `/api/products/${encodeURIComponent(product.id)}/history`,
      );
      expect(sauceHistoryRes.status).toBe(200);
      const sauceHistory =
        (await sauceHistoryRes.json()) as ProductPriceHistoryResponse;
      expect(sauceHistory.brand).toBe("Jensens Køkken");
      expect(sauceHistory.points.map((p) => p.chainId).sort()).toEqual([
        "365discount",
        "lidl",
      ]);
    }

    const sodaGroup = body.groups.find((g) => g.categoryId === "drikkevarer");
    expect(sodaGroup).toBeDefined();
    expect(sodaGroup?.offerCount).toBe(2);
    expect(sodaGroup?.chainCount).toBe(2);
  });

  it("normalizes apostrophe variants (Stryhn's, STRYHN’S, Stryhns) and compound spacing (herregårds rødkål vs Herregårdsrødkål) into the same Brand and Product", async () => {
    const app = await syncFixture(
      {
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
      },
      {
        "rema-w49": [
          makeOffer({
            externalId: "rema-stryhns",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Stryhn's Grovhakket Leverpostej",
            description: "450 g",
            totalPrice: 15,
          }),
          makeOffer({
            externalId: "rema-roedkaal",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Beauvais herregårds rødkål",
            description: "580 g",
            totalPrice: 14,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "netto-stryhns",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "STRYHN’S Grovhakket Leverpostej",
            description: "450 g",
            totalPrice: 12,
          }),
          makeOffer({
            externalId: "netto-roedkaal",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Beauvais Herregårdsrødkål",
            description: "370 g",
            totalPrice: 11,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "lidl-stryhns",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Stryhns Grovhakket Leverpostej",
            description: "450 g",
            totalPrice: 14,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=false");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;

    expect(body.groups).toHaveLength(2);

    const stryhnsGroup = body.groups.find(
      (g) => g.categoryId === "paalaeg-og-koel",
    );
    expect(stryhnsGroup).toBeDefined();
    expect(stryhnsGroup?.brand).toBe("Stryhns");
    expect(stryhnsGroup?.offerCount).toBe(3);
    expect(stryhnsGroup?.chainCount).toBe(3);

    const beauvaisGroup = body.groups.find(
      (g) => g.categoryId === "kolonial-og-konserves",
    );
    expect(beauvaisGroup).toBeDefined();
    expect(beauvaisGroup?.brand).toBe("Beauvais");
    expect(beauvaisGroup?.offerCount).toBe(2);
    expect(beauvaisGroup?.chainCount).toBe(2);

    const beauvaisHistoryRes = await app.request(
      `/api/products/${encodeURIComponent(beauvaisGroup!.productId)}/history`,
    );
    expect(beauvaisHistoryRes.status).toBe(200);
    const beauvaisHistory =
      (await beauvaisHistoryRes.json()) as ProductPriceHistoryResponse;
    expect(beauvaisHistory.points.map((p) => p.chainId).sort()).toEqual([
      "netto",
      "rema-1000",
    ]);
  });

  it("guards Brand extraction against false positives ('Aalborg Taffel Akvavit' != Taffel, 'Royal Greenland' != Royal) while preserving genuine Taffel and Royal Brands", async () => {
    const app = await syncFixture(
      {
        meny: [makeCircular("meny", "meny-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
      },
      {
        "meny-w49": [
          makeOffer({
            externalId: "meny-akvavit",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Aalborg Taffel Akvavit",
            description: "70 cl",
            totalPrice: 99,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "netto-taffel-chips",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Taffel Chips",
            description: "175 g",
            totalPrice: 12,
          }),
        ],
        "rema-w49": [
          makeOffer({
            externalId: "rema-royal-greenland",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Royal Greenland Rejer",
            description: "170/340 g",
            totalPrice: 35,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "lidl-royal-export",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Royal Export Øl",
            description: "6 x 33 cl",
            totalPrice: 30,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=false");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;
    const byExtId = new Map(
      body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]).map((o) => [
        o.externalId,
        o,
      ]),
    );

    expect(byExtId.get("meny-akvavit")).toMatchObject({
      brand: "Aalborg",
      categoryId: "oel-vin-og-spiritus",
    });
    expect(byExtId.get("netto-taffel-chips")).toMatchObject({
      brand: "Taffel",
      categoryId: "slik-og-snacks",
    });
    expect(byExtId.get("rema-royal-greenland")).toMatchObject({
      brand: "Royal Greenland",
      categoryId: "fisk-og-skaldyr",
    });
    expect(byExtId.get("lidl-royal-export")).toMatchObject({
      brand: "Royal",
      categoryId: "oel-vin-og-spiritus",
    });

    const productsRes = await app.request("/api/products");
    expect(productsRes.status).toBe(200);
    const productsBody = (await productsRes.json()) as {
      products: Array<{ name: string; brand: string | null }>;
    };
    const akvavitProd = productsBody.products.find((p) =>
      p.name.includes("Aalborg Taffel Akvavit"),
    );
    const prawnsProd = productsBody.products.find((p) =>
      p.name.includes("Royal Greenland Rejer"),
    );
    expect(akvavitProd?.brand).not.toBe("Taffel");
    expect(prawnsProd?.brand).not.toBe("Royal");
  });

  it("matches unbranded staples across origin/preparation filler words while keeping private-label Products and Frisk pasta vs dry Pasta distinct", async () => {
    const app = await syncFixture(
      {
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
        meny: [makeCircular("meny", "meny-w49")],
      },
      {
        "rema-w49": [
          makeOffer({
            externalId: "rema-loeg",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Løg",
            description: "1 kg",
            totalPrice: 8,
          }),
          makeOffer({
            externalId: "rema-flaeskesteg",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Ovnklar flæskesteg",
            description: "1 kg",
            totalPrice: 25,
          }),
          makeOffer({
            externalId: "rema-skaereost",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "REMA 1000 Skæreost",
            description: "500 g",
            totalPrice: 35,
          }),
          makeOffer({
            externalId: "rema-frisk-pasta",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Frisk pasta",
            description: "250 g",
            totalPrice: 15,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "netto-danske-loeg",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Danske løg",
            description: "1 kg",
            totalPrice: 9,
          }),
          makeOffer({
            externalId: "netto-flaeskesteg",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Flæskesteg af dansk gris",
            description: "1 kg",
            totalPrice: 29,
          }),
          makeOffer({
            externalId: "netto-pasta",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Pasta",
            description: "500 g",
            totalPrice: 10,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "lidl-guleroedder",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Gulerødder",
            description: "1 kg",
            totalPrice: 10,
          }),
          makeOffer({
            externalId: "lidl-milbona-ost",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Milbona Skæreost",
            description: "500 g",
            totalPrice: 32,
          }),
          makeOffer({
            externalId: "lidl-friske-tomater",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Friske tomater",
            description: "500 g",
            totalPrice: 12,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "365-danske-guleroedder",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Danske gulerødder",
            description: "1 kg",
            totalPrice: 8,
          }),
        ],
        "meny-w49": [
          makeOffer({
            externalId: "meny-tomater",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Tomater",
            description: "500 g",
            totalPrice: 14,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=false");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;

    const findGroupByOfferExtId = (extId: string) =>
      body.groups.find((g) =>
        [g.bestOffer, ...g.alternativeOffers].some((o) => o.externalId === extId),
      );

    // Unbranded staples merge across origin/preparation fillers
    const loegGroup = findGroupByOfferExtId("rema-loeg");
    expect(loegGroup?.offerCount).toBe(2);
    expect(loegGroup?.chainCount).toBe(2);
    expect(findGroupByOfferExtId("netto-danske-loeg")?.productId).toBe(
      loegGroup?.productId,
    );

    const gulerodGroup = findGroupByOfferExtId("lidl-guleroedder");
    expect(gulerodGroup?.offerCount).toBe(2);
    expect(gulerodGroup?.chainCount).toBe(2);
    expect(findGroupByOfferExtId("365-danske-guleroedder")?.productId).toBe(
      gulerodGroup?.productId,
    );

    const flaeskestegGroup = findGroupByOfferExtId("rema-flaeskesteg");
    expect(flaeskestegGroup?.offerCount).toBe(2);
    expect(flaeskestegGroup?.chainCount).toBe(2);
    expect(findGroupByOfferExtId("netto-flaeskesteg")?.productId).toBe(
      flaeskestegGroup?.productId,
    );

    const tomaterGroup = findGroupByOfferExtId("lidl-friske-tomater");
    expect(tomaterGroup?.offerCount).toBe(2);
    expect(tomaterGroup?.chainCount).toBe(2);
    expect(findGroupByOfferExtId("meny-tomater")?.productId).toBe(
      tomaterGroup?.productId,
    );

    // Private-label Products remain distinct in same Category
    const remaOstGroup = findGroupByOfferExtId("rema-skaereost");
    const milbonaOstGroup = findGroupByOfferExtId("lidl-milbona-ost");
    expect(remaOstGroup?.categoryId).toBe("ost");
    expect(milbonaOstGroup?.categoryId).toBe("ost");
    expect(remaOstGroup?.brand).toBe("REMA 1000");
    expect(milbonaOstGroup?.brand).toBe("Milbona");
    expect(remaOstGroup?.productId).not.toBe(milbonaOstGroup?.productId);

    // Frisk pasta vs dry Pasta remain distinct
    const friskPastaGroup = findGroupByOfferExtId("rema-frisk-pasta");
    const dryPastaGroup = findGroupByOfferExtId("netto-pasta");
    expect(friskPastaGroup?.categoryId).toBe("paalaeg-og-koel");
    expect(dryPastaGroup?.categoryId).toBe("pasta-ris-og-korn");
    expect(friskPastaGroup?.productId).not.toBe(dryPastaGroup?.productId);
  });

  it("prevents over-merging regular Products with alkoholfri, laktosefri, glutenfri, sukkerfri, and vegansk variants", async () => {
    const app = await syncFixture(
      {
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        netto: [makeCircular("netto", "netto-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
        "365discount": [makeCircular("365discount", "365-w49")],
        meny: [makeCircular("meny", "meny-w49")],
      },
      {
        "rema-w49": [
          makeOffer({
            externalId: "rema-regular-beer",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Tuborg/Carlsberg Øl",
            description: "6 x 33 cl",
            totalPrice: 30,
          }),
          makeOffer({
            externalId: "rema-regular-milk",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Arla Letmælk Økologisk",
            description: "1 l",
            totalPrice: 12,
          }),
          makeOffer({
            externalId: "rema-regular-candy",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Haribo Matador Mix",
            description: "325 g",
            totalPrice: 20,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "netto-alkoholfri-beer",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Carlsberg eller Tuborg Alkoholfri Øl",
            description: "6 x 33 cl",
            totalPrice: 30,
          }),
          makeOffer({
            externalId: "netto-laktosefri-milk",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Arla Laktosefri Letmælk Økologisk",
            description: "1 l",
            totalPrice: 15,
          }),
          makeOffer({
            externalId: "netto-sukkerfri-candy",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Haribo Sukkerfri Matador Mix",
            description: "250 g",
            totalPrice: 22,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "lidl-regular-bread",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Schulstad Rugbrød Solsikke",
            description: "850 g",
            totalPrice: 14,
          }),
          makeOffer({
            externalId: "lidl-regular-spread",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "Naturli Smørbar Blok",
            description: "200 g",
            totalPrice: 16,
          }),
        ],
        "365-w49": [
          makeOffer({
            externalId: "365-glutenfri-bread",
            circularExternalId: "365-w49",
            chainExternalId: "365discount",
            title: "Schulstad Glutenfri Rugbrød Solsikke",
            description: "500 g",
            totalPrice: 25,
          }),
        ],
        "meny-w49": [
          makeOffer({
            externalId: "meny-vegansk-spread",
            circularExternalId: "meny-w49",
            chainExternalId: "meny",
            title: "Naturli Vegansk Smørbar Blok",
            description: "200 g",
            totalPrice: 18,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=false");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;

    expect(body.groups).toHaveLength(10);

    // An Alternative Offer links to one Product per alternative (ADR-0010).
    const productIdsByExtId = new Map(
      body.groups.flatMap((g) =>
        [g.bestOffer, ...g.alternativeOffers].map((o) => [
          o.externalId,
          o.products.map((p) => p.id),
        ]),
      ),
    );

    const separatedPairs: Array<[string, string]> = [
      ["rema-regular-beer", "netto-alkoholfri-beer"],
      ["rema-regular-milk", "netto-laktosefri-milk"],
      ["lidl-regular-bread", "365-glutenfri-bread"],
      ["rema-regular-candy", "netto-sukkerfri-candy"],
      ["lidl-regular-spread", "meny-vegansk-spread"],
    ];

    for (const [regularExtId, variantExtId] of separatedPairs) {
      const regularProdIds = productIdsByExtId.get(regularExtId);
      const variantProdIds = productIdsByExtId.get(variantExtId);
      expect(regularProdIds, regularExtId).toBeDefined();
      expect(variantProdIds?.length, variantExtId).toBeGreaterThan(0);
      for (const variantProdId of variantProdIds!) {
        expect(regularProdIds, `${regularExtId} vs ${variantExtId}`).not.toContain(
          variantProdId,
        );

        const historyRes = await app.request(
          `/api/products/${encodeURIComponent(variantProdId)}/history`,
        );
        expect(historyRes.status).toBe(200);
        const history = (await historyRes.json()) as ProductPriceHistoryResponse;
        expect(history.points).toHaveLength(1);
      }
    }
  });

  it("guards Royal brand against fish titles (Royal Skagenfood), strips Lidl Circular bracket numbers ([ 5 ]), and matches compound-spaced Chef Select variants (#59)", async () => {
    const app = await syncFixture(
      {
        "rema-1000": [makeCircular("rema-1000", "rema-w49")],
        lidl: [makeCircular("lidl", "lidl-w49")],
        netto: [makeCircular("netto", "netto-w49")],
      },
      {
        "rema-w49": [
          makeOffer({
            externalId: "royal-skagenfood-laks",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Royal Skagenfood filet long sliced eller økologisk koldrøget laks",
            totalPrice: 69,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "royal-oel",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Royal Øl",
            totalPrice: 69,
          }),
        ],
        "lidl-w49": [
          makeOffer({
            externalId: "crivit-bracketed-5",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CRIVIT [ 5 ] Skistrømper",
            totalPrice: 30,
          }),
          makeOffer({
            externalId: "crivit-plain",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CRIVIT Skistrømper",
            totalPrice: 35,
          }),
          makeOffer({
            externalId: "chef-select-hyphen",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CHEF SELECT Chili-cheese-nuggets, gouda-ringe eller mozzarellasticks",
            totalPrice: 18,
          }),
          makeOffer({
            externalId: "chef-select-compound",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "CHEF SELECT Chili-cheese-nuggets, goudaringe eller mozzarellasticks",
            totalPrice: 20,
          }),
        ],
      },
    );

    const offersRes = await app.request("/api/offers?window=current&includeNonFood=true");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;

    const royalSalmon = body.groups.find((g) =>
      g.bestOffer.externalId === "royal-skagenfood-laks",
    );
    expect(royalSalmon).toBeDefined();
    expect(royalSalmon?.brand).toBeNull();
    expect(royalSalmon?.categoryId).toBe("fisk-og-skaldyr");

    const royalBeer = body.groups.find((g) =>
      g.bestOffer.externalId === "royal-oel",
    );
    expect(royalBeer?.brand).toBe("Royal");

    const crivitGroup = body.groups.find((g) =>
      g.bestOffer.externalId === "crivit-bracketed-5" ||
      g.bestOffer.externalId === "crivit-plain",
    );
    expect(crivitGroup).toBeDefined();
    expect(crivitGroup?.productName).toBe("CRIVIT Skistrømper");
    expect(crivitGroup?.offerCount).toBe(2);

    // Each alternative is classified on its own text (ADR-0010): the two
    // Offers share their nuggets and mozzarellasticks Products. "gouda-ringe"
    // finds the cheese Category and "goudaringe" does not, so those two stay
    // apart for now.
    const chefSelectProductIds = (externalId: string) =>
      body.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .find((o) => o.externalId === externalId)!
        .products.map((p) => p.id);
    const sharedChefSelectProducts = chefSelectProductIds(
      "chef-select-hyphen",
    ).filter((id) =>
      chefSelectProductIds("chef-select-compound").includes(id),
    );
    expect(sharedChefSelectProducts).toEqual([
      "prod:chef-select-chili-cheese-nuggets",
      "prod:chef-select-mozzarellasticks",
    ]);
  });
  it("names and matches a Multi-item Offer by the numbered items in its description, not its Brand-only title (#83)", async () => {
    const app = await syncFixture(
      { lidl: [makeCircular("lidl", "lidl-w49")] },
      {
        "lidl-w49": [
          makeOffer({
            externalId: "livarno-towels",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "LIVARNO",
            description: "[ 1 ] Håndklæde: 50 x 100 cm. 2-pak.\n[ 2 ] Badehåndklæde: 70 x 140 cm.",
            totalPrice: 79,
          }),
          makeOffer({
            externalId: "livarno-bath",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "LIVARNO",
            description: "[ 1 ] Badekåbe: S-XL.\n[ 2 ] Bademåtte: 50 x 80 cm.",
            totalPrice: 149,
          }),
        ],
      },
    );

    const body = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;

    const towels = body.groups.find((g) => g.bestOffer.externalId === "livarno-towels");
    const bath = body.groups.find((g) => g.bestOffer.externalId === "livarno-bath");
    expect(towels).toBeDefined();
    expect(bath).toBeDefined();
    expect(towels?.productId).not.toBe(bath?.productId);
    expect(towels?.productName).not.toBe("LIVARNO HOME");
    expect(towels?.productName).toContain("Håndklæde");
    expect(towels?.productName).toContain("Badehåndklæde");
    expect(bath?.productName).toContain("Badekåbe");
    expect(bath?.productName).toContain("Bademåtte");
  });
  it("matches Multi-item Offers regardless of item order, reads items without a colon, and keeps unrecognized Brand words in front (#83)", async () => {
    const app = await syncFixture(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        netto: [makeCircular("netto", "netto-w49")],
      },
      {
        "lidl-w49": [
          makeOffer({
            externalId: "esmara-men-a",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "ESMARA MEN",
            description: "[ 1 ] Rullekravetrøje: S-XL.\n[ 2 ] Fløjlsbukser: 48-56.",
            totalPrice: 99,
          }),
          makeOffer({
            externalId: "ultimate-speed",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "ULTIMATE SPEED",
            description: "[ 1 ] Heldække til bil\nBeskytter mod frost og sne.\n[ 2 ] Isskraber: Med handske.",
            totalPrice: 129,
          }),
          makeOffer({
            externalId: "parkside",
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: "ESSENTIALS/PARKSIDE",
            description: "[ 1 ] Pandelampe: 3 lysfunktioner.\n[ 3 ] Batteridreven minihåndlampe",
            totalPrice: 49,
          }),
        ],
        "netto-w49": [
          makeOffer({
            externalId: "esmara-men-b",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "ESMARA MEN",
            description: "[ 1 ] Fløjlsbukser: 48-56.\n[ 2 ] Rullekravetrøje: S-XL.",
            totalPrice: 109,
          }),
        ],
      },
    );

    const body = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;

    const esmara = body.groups.find((g) =>
      g.bestOffer.externalId === "esmara-men-a" ||
      g.bestOffer.externalId === "esmara-men-b",
    );
    expect(esmara?.offerCount).toBe(2);
    expect(esmara?.productName).toMatch(/^esmara men /i);
    expect(esmara?.productName).toContain("Rullekravetrøje");
    expect(esmara?.productName).toContain("Fløjlsbukser");

    const ultimateSpeed = body.groups.find((g) => g.bestOffer.externalId === "ultimate-speed");
    expect(ultimateSpeed?.productName).toContain("Heldække til bil");
    expect(ultimateSpeed?.productName).not.toContain("Beskytter");
    expect(ultimateSpeed?.productName).toContain("Isskraber");

    const parkside = body.groups.find((g) => g.bestOffer.externalId === "parkside");
    expect(parkside?.brand).toBe("PARKSIDE");
    expect(parkside?.productName).toContain("Pandelampe");
    expect(parkside?.productName).toContain("Batteridreven minihåndlampe");
  });

  it("keys lettered variants, lowercase titles, and Brand-only titles without numbered items by their title alone (#83)", async () => {
    const twins = [
      { id: "lyspanel", title: "LIVARNO LED-lyspanel", description: "[ A ] 98 x 20 cm, 30 W.\n[ B ] 60 x 60 cm, 36 W." },
      { id: "hjemmesko", title: "ESMARA/ ESMARA MEN Hjemmesko", description: "[1] 36/37-40/41\n[2] 41/42-45/46" },
      { id: "castello", title: "CASTELLO", description: "Ost i skiver. 150 g." },
      { id: "tefal", title: "TEFAL Pander og gryder", description: "[ 1 ] Stegepande: Ø 24 cm.\n[ 2 ] Gryde: 3 l." },
    ];
    const app = await syncFixture(
      {
        lidl: [makeCircular("lidl", "lidl-w49")],
        netto: [makeCircular("netto", "netto-w49")],
      },
      {
        "lidl-w49": twins.map((t) =>
          makeOffer({
            externalId: `${t.id}-described`,
            circularExternalId: "lidl-w49",
            chainExternalId: "lidl",
            title: t.title,
            description: t.description,
          }),
        ),
        "netto-w49": twins.map((t) =>
          makeOffer({
            externalId: `${t.id}-plain`,
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: t.title,
            totalPrice: 25,
          }),
        ),
      },
    );

    const body = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;

    for (const t of twins) {
      const group = body.groups.find((g) =>
        g.bestOffer.externalId === `${t.id}-described` ||
        g.bestOffer.externalId === `${t.id}-plain`,
      );
      expect(group?.offerCount, t.title).toBe(2);
    }
  });
});
