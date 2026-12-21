import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import { type AppDatabase, createD1Database } from "../../src/server/db/database.js";
import type {
  ExternalCircular,
  ExternalOffer,
  ExternalQuantity,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferVariant,
  OfferVariantsAnswer,
} from "../../src/server/ingestion/offer-variant-source.js";
import type {
  OfferDto,
  OffersResponse,
  ProductPriceHistoryResponse,
} from "../../src/shared/types.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

const NOW = new Date("2026-12-02T12:00:00.000Z");
const WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};
const CIRCULAR: ExternalCircular = {
  source: "fake",
  externalId: "uge",
  chainExternalId: "rema-1000",
  label: "Uge 49",
  ...WEEK,
  isNonFood: false,
  offerCount: 1,
  rawSnapshot: {},
};
const TITLE = "Karolines Køkken piskefløde 36% eller Arla sødmælk 3.5%";
const CREAM: OfferVariant = { name: "PISKEFLØDE 36%", size: 0.5, unit: "liter" };
const MILK: OfferVariant = { name: "SØDMÆLK 3,5%", size: 1, unit: "liter" };

/** [Unit Price min, Unit Price max, pack size] */
type Values = [number | null, number | null, string | null];
const CREAM_NAME = "Karolines Køkken piskefløde 36%";
const MILK_NAME = "Arla sødmælk 3.5%";
/** What the Products of {@link dairyOffer} get from CREAM and MILK. */
const CREAM_OWN: Record<string, Values> = { [CREAM_NAME]: [20, 20, "0,5 l"] };
const BOTH_OWN: Record<string, Values> = {
  ...CREAM_OWN,
  [MILK_NAME]: [10, 10, "1 l"],
};
const NONE_OWN: Record<string, Values> = {
  [CREAM_NAME]: [10, 20, "0,5–1 l"],
  [MILK_NAME]: [10, 20, "0,5–1 l"],
};

function quantity(
  unitSymbol: "l" | "cl" | "g" | "kg" | "pcs",
  sizeFrom: number,
  sizeTo = sizeFrom,
  pieces: Partial<ExternalQuantity> = {},
): ExternalQuantity {
  const [siUnitSymbol, siFactor] = (
    { l: ["l", 1], cl: ["l", 0.01], g: ["kg", 0.001], kg: ["kg", 1], pcs: ["pcs", 1] } as const
  )[unitSymbol];
  return {
    unitSymbol,
    siUnitSymbol,
    siFactor,
    sizeFrom,
    sizeTo,
    piecesFrom: 1,
    piecesTo: 1,
    piecesMin: null,
    piecesMax: null,
    ...pieces,
  };
}

/** "Piskefløde eller sødmælk", 0,5–1 l for 10 kr.: 10–20 kr/l. */
function dairyOffer(overrides: Partial<ExternalOffer> = {}): ExternalOffer {
  return {
    source: "fake",
    externalId: "mejeri",
    circularExternalId: "uge",
    chainExternalId: "rema-1000",
    title: TITLE,
    description: "0,5-1 l",
    totalPrice: 10,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WEEK,
    circularPage: 1,
    rawQuantity: quantity("l", 0.5, 1),
    rawSnapshot: {},
    ...overrides,
  };
}

function read(...variants: OfferVariant[]): OfferVariantsAnswer {
  return { status: "read", variants };
}

const UNAVAILABLE: OfferVariantsAnswer = { status: "unavailable", cause: "HTTP 403" };

describe("A Product's own Unit Price in an Alternative Offer (#147)", () => {
  const openDbs: AppDatabase[] = [];
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function setUp(
    offers: ExternalOffer[],
    answers: Record<string, OfferVariantsAnswer>,
    db: AppDatabase = createDatabase(":memory:"),
  ) {
    const upstream = { now: NOW, circulars: [CIRCULAR], offers, answers };
    openDbs.push(db);
    const app = createApp({
      db,
      clock: () => upstream.now,
      dataSource: {
        sourceName: "fake",
        fetchCirculars: async (chainIds) =>
          upstream.circulars.filter((c) => chainIds.includes(c.chainExternalId)),
        fetchOffers: async (id) =>
          upstream.offers.filter((o) => o.circularExternalId === id),
      },
      variantSource: {
        fetchVariants: async () => new Map(Object.entries(upstream.answers)),
      },
    });
    const post = async (path: string, body?: unknown) => {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.status).toBeLessThan(300);
    };
    const offerDtos = async (): Promise<OfferDto[]> => {
      const body = (await (
        await app.request("/api/offers?window=current")
      ).json()) as OffersResponse;
      return body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
    };
    return {
      db,
      app,
      upstream,
      post,
      offerDtos,
      sync: () => post("/api/sync"),
      /** The values per Product name of the only Offer. */
      async products(): Promise<Record<string, Values>> {
        const dtos = await offerDtos();
        expect(dtos).toHaveLength(1);
        return Object.fromEntries(
          dtos[0]!.products.map((p) => [
            p.name,
            [p.unitPriceMin, p.unitPriceMax, p.packSizeDisplay] as Values,
          ]),
        );
      },
    };
  }

  async function productsAfterSync(
    offer: ExternalOffer,
    ...variants: OfferVariant[]
  ): Promise<Values[]> {
    const { sync, products } = setUp([offer], { [offer.externalId]: read(...variants) });
    await sync();
    return Object.values(await products());
  }

  it("gives each alternative the pack size and Unit Price of its variant", async () => {
    const { sync, products, offerDtos } = setUp([dairyOffer()], {
      mejeri: read(CREAM, MILK),
    });
    await sync();

    expect(await products()).toEqual(BOTH_OWN);
    // The Offer as a whole keeps its range.
    expect((await offerDtos())[0]).toMatchObject({
      unitPriceMin: 10,
      unitPriceMax: 20,
      standardUnit: "l",
      packSizeDisplay: "0,5–1 l",
    });
  });

  it.each<[string, Partial<ExternalOffer>, OfferVariant[], Record<string, Values>]>([
    [
      "the variant has no size",
      {},
      [CREAM, { ...MILK, size: null, unit: null }],
      { ...NONE_OWN, ...CREAM_OWN },
    ],
    [
      "the size is outside the Offer's size range",
      {},
      [CREAM, { ...MILK, size: 33 }],
      { ...NONE_OWN, ...CREAM_OWN },
    ],
    [
      "the size is in another standard unit",
      {},
      [CREAM, { ...MILK, unit: "kilogram" }],
      { ...NONE_OWN, ...CREAM_OWN },
    ],
    [
      "the variant matches no alternative",
      {},
      [CREAM, { ...MILK, name: "KAKAOMÆLK" }],
      { ...NONE_OWN, ...CREAM_OWN },
    ],
    [
      "the variant has another known Brand",
      {},
      [CREAM, { ...MILK, name: "THISE SØDMÆLK 3,5%" }],
      { ...NONE_OWN, ...CREAM_OWN },
    ],
    ["the Offer has no size from Tjek", { rawQuantity: null }, [CREAM, MILK], NONE_OWN],
    [
      "the pack count is a range",
      { rawQuantity: quantity("l", 0.5, 1, { piecesFrom: 2, piecesTo: 4 }) },
      [CREAM, MILK],
      {
        [CREAM_NAME]: [2.5, 10, "2–4 x 0,5–1 l"],
        [MILK_NAME]: [2.5, 10, "2–4 x 0,5–1 l"],
      },
    ],
  ])("keeps the Offer's when %s", async (_, overrides, variants, expected) => {
    const { sync, products } = setUp([dairyOffer(overrides)], {
      mejeri: read(...variants),
    });
    await sync();
    expect(await products()).toEqual(expected);
  });

  it("keeps the Offer's when the variant matches two alternatives", async () => {
    const values = await productsAfterSync(
      dairyOffer({ title: "Arla sødmælk eller Thise sødmælk" }),
      { ...MILK, name: "SØDMÆLK" },
      { ...CREAM, name: "ARLA SØDMÆLK" },
    );
    // The branded variant is assigned; the one without a Brand fits both.
    expect(values).toEqual([
      [20, 20, "0,5 l"],
      [10, 20, "0,5–1 l"],
    ]);
  });

  it("gives an Offer's only Product no Unit Price of its own", async () => {
    expect(
      await productsAfterSync(
        dairyOffer({ title: "Arla sødmælk 3.5%" }),
        { ...MILK, name: "ARLA SØDMÆLK 3,5%" },
      ),
    ).toEqual([[10, 20, "0,5–1 l"]]);
  });

  describe("weight", () => {
    const meatOffer = (description: string) =>
      dairyOffer({
        title: "Tulip bacon eller Gøl medister",
        description,
        rawQuantity: quantity("g", 400, 800),
        totalPrice: 18,
      });
    const variants: OfferVariant[] = [
      { name: "TULIP BACON", size: 400, unit: "gram" },
      { name: "GØL MEDISTER", size: 0.8, unit: "kilogram" },
    ];

    it.each([
      "PR. ½ KG",
      "Flere varianter. Pr. kg",
      "PR. ½ KG\nVed køb af flere end 2 stk. pr. dag er prisen 3995 pr. ½ kg\nPartivare. 13.90 pr. kg",
      "Pr. 100 g",
    ])("keeps the Offer's when it is sold by weight: %s", async (description) => {
      const [first, second] = await productsAfterSync(
        meatOffer(description),
        ...variants,
      );
      expect(first).toEqual(second);
    });

    it.each([
      "400-800 g. Pr. kg max. 45,00",
      "400-800 g. Pr. kg 22,50-45,00",
      "400-800 g. 45.00 pr. kg",
      "400-800 g. Max. 45,- pr. kg",
    ])("is not kept back by a printed Unit Price: %s", async (description) => {
      expect(
        (await productsAfterSync(meatOffer(description), ...variants)).sort(
          (a, b) => a[0]! - b[0]!,
        ),
      ).toEqual([
        [22.5, 22.5, "0,8 kg"],
        [45, 45, "400 g"],
      ]);
    });
  });

  it("drops a Unit Price outside the Offer's range", async () => {
    // The drained weight, 0,4 kg, gives the Offer's Unit Price.
    const values = await productsAfterSync(
      dairyOffer({
        title: "Mutti tomater eller Heinz bønner",
        description: "240/400 g",
        rawQuantity: quantity("g", 400),
        totalPrice: 12,
      }),
      { name: "MUTTI TOMATER", size: 400, unit: "gram" },
      { name: "HEINZ BØNNER", size: 400, unit: "gram" },
    );
    expect(values).toEqual([
      [50, 50, "240 g"],
      [50, 50, "240 g"],
    ]);
  });

  it("gives a range for several sizes of one alternative, counting duplicates once", async () => {
    const { sync, products } = setUp(
      [dairyOffer({ rawQuantity: quantity("l", 0.25, 1), totalPrice: 10 })],
      {
        mejeri: read(
          { ...MILK, size: 50, unit: "centiliter" },
          MILK,
          MILK,
          { ...CREAM, size: 250, unit: "milliliter" },
          { ...CREAM, size: 500, unit: "milliliter" },
          { ...CREAM, size: 500, unit: "milliliter" },
        ),
      },
    );
    await sync();
    expect(await products()).toEqual({
      [MILK_NAME]: [10, 20, "0,5–1 l"],
      [CREAM_NAME]: [20, 40, "250–500 ml"],
    });
  });

  it.each<[string, Partial<ExternalOffer>, Record<string, Values>]>([
    [
      "multi-buy",
      { description: "0,5-1 l. 2 stk. for 20,-", totalPrice: 20 },
      BOTH_OWN,
    ],
    [
      "multipack",
      {
        totalPrice: 40,
        rawQuantity: quantity("l", 0.5, 1, { piecesFrom: 4, piecesTo: 4 }),
      },
      {
        [CREAM_NAME]: [20, 20, "4 x 0,5 l"],
        [MILK_NAME]: [10, 10, "4 x 1 l"],
      },
    ],
    [
      "member price",
      {
        totalPrice: 15,
        description: "0,5-1 l + PRIS 10:- Gælder kun med Netto+ appen",
        chainExternalId: "netto",
      },
      BOTH_OWN,
    ],
  ])("counts a %s as the Offer's Unit Price does", async (_, overrides, expected) => {
    const { sync, products, upstream } = setUp([dairyOffer(overrides)], {
      mejeri: read(CREAM, MILK),
    });
    upstream.circulars = [
      { ...CIRCULAR, chainExternalId: overrides.chainExternalId ?? "rema-1000" },
    ];
    await sync();
    expect(await products()).toEqual(expected);
  });

  it("shows the pack count when the text lists two multipacks", async () => {
    const values = await productsAfterSync(
      dairyOffer({
        title: "Grøn Tuborg eller Carlsberg pilsner",
        description: "6 x 33 cl eller 6 x 50 cl",
        rawQuantity: quantity("cl", 33, 50, { piecesFrom: 6, piecesTo: 6 }),
        totalPrice: 60,
      }),
      { name: "GRØN TUBORG", size: 33, unit: "centiliter" },
      { name: "CARLSBERG PILSNER", size: 50, unit: "centiliter" },
    );
    expect(values.sort((a, b) => a[0]! - b[0]!)).toEqual([
      [20, 20, "6 x 50 cl"],
      [30.3, 30.3, "6 x 33 cl"],
    ]);
  });

  it("follows a new price from the stored variants when the enrichment fails", async () => {
    const { sync, products, upstream } = setUp([dairyOffer()], {
      mejeri: read(CREAM, MILK),
    });
    await sync();
    upstream.offers = [dairyOffer({ totalPrice: 12 })];
    upstream.answers = { mejeri: UNAVAILABLE };
    await sync();

    expect(await products()).toEqual({
      [CREAM_NAME]: [24, 24, "0,5 l"],
      [MILK_NAME]: [12, 12, "1 l"],
    });
  });

  it("drops an own Unit Price when the stored variants no longer count", async () => {
    const { sync, products, upstream } = setUp([dairyOffer()], {
      mejeri: read(CREAM, MILK),
    });
    await sync();
    upstream.offers = [dairyOffer({ rawQuantity: null })];
    await sync();

    expect(await products()).toEqual(NONE_OWN);
  });

  it("creates and changes no Product from a variant", async () => {
    const productRows = (db: AppDatabase) =>
      db.sqlite!
        .prepare("SELECT id, name, brand, category_id, item_type_id FROM products ORDER BY id")
        .all();
    const without = setUp([dairyOffer()], {});
    const withVariants = setUp([dairyOffer()], {
      mejeri: read(CREAM, MILK, { name: "THISE KAKAOMÆLK", size: 1, unit: "liter" }),
    });
    await without.sync();
    await withVariants.sync();

    expect(productRows(withVariants.db)).toEqual(productRows(without.db));
  });

  it("applies Alias Rules to a variant's name", async () => {
    const postej: OfferVariant = { name: "FRANSK POSTEJ", size: 1, unit: "liter" };
    const { sync, post, upstream, offerDtos } = setUp(
      [
        dairyOffer(),
        dairyOffer({
          externalId: "postej",
          title: "Fransk postej",
          description: "1 l",
          rawQuantity: quantity("l", 1),
        }),
      ],
      { mejeri: read(CREAM, postej) },
    );
    await sync();
    const productIdOf = async (name: string) =>
      (await offerDtos()).flatMap((o) => o.products).find((p) => p.name === name)!.id;
    await post("/api/alias-rules/merge-products", {
      sourceProductId: await productIdOf("Fransk postej"),
      targetProductId: await productIdOf(MILK_NAME),
    });
    upstream.offers = [dairyOffer()];
    upstream.circulars = [CIRCULAR];
    await sync();

    const mejeri = (await offerDtos()).find((o) => o.title === TITLE)!;
    expect(
      mejeri.products.find((p) => p.name === MILK_NAME),
    ).toMatchObject({ unitPriceMin: 10, unitPriceMax: 10, packSizeDisplay: "1 l" });
  });

  it("gives a stored Offer's Products their own from a duplicate's variants", async () => {
    const { sync, products, upstream } = setUp([dairyOffer()], {});
    await sync();
    expect(await products()).toEqual(NONE_OWN);

    upstream.circulars = [
      { ...CIRCULAR, externalId: "weekend", validFrom: "2026-12-04T00:00:00.000Z" },
    ];
    upstream.offers = [
      dairyOffer({
        externalId: "kopi",
        circularExternalId: "weekend",
        validFrom: "2026-12-04T00:00:00.000Z",
      }),
    ];
    upstream.answers = { kopi: read(CREAM, MILK) };
    await sync();

    expect(await products()).toEqual(BOTH_OWN);
  });

  it("keeps them when an Alias Rule makes two expired Offers duplicates and the survivor had no variants", async () => {
    const kakao = "Thise kakaomælk";
    const { db, app, sync, post, offerDtos, upstream } = setUp(
      [
        dairyOffer({ externalId: "a", title: `${MILK_NAME} eller ${CREAM_NAME}` }),
        dairyOffer({ externalId: "b", title: `${kakao} eller ${CREAM_NAME}` }),
      ],
      { b: read({ ...MILK, name: "THISE KAKAOMÆLK" }, CREAM) },
    );
    await sync();
    const products = (await offerDtos()).flatMap((o) => o.products);
    const idOf = (name: string) => products.find((p) => p.name === name)!.id;
    expect(products.find((p) => p.name === kakao)).toMatchObject({
      unitPriceMin: 10,
      unitPriceMax: 10,
    });
    await post("/api/alias-rules/merge-products", {
      sourceProductId: idOf(kakao),
      targetProductId: idOf(MILK_NAME),
    });

    upstream.now = new Date("2026-12-09T12:00:00.000Z");
    upstream.circulars = [];
    upstream.offers = [];
    await sync();

    const pointsOf = async (name: string) => {
      const res = await app.request(`/api/products/${idOf(name)}/history`);
      const { points } = (await res.json()) as ProductPriceHistoryResponse;
      return points.map((p) => [p.title, p.unitPriceMin, p.unitPriceMax, p.packSizeDisplay]);
    };
    const title = `${MILK_NAME} eller ${CREAM_NAME}`;
    expect(await pointsOf(MILK_NAME)).toEqual([[title, 10, 10, "1 l"]]);
    expect(await pointsOf(CREAM_NAME)).toEqual([[title, 20, 20, "0,5 l"]]);
    const backfill = await new BackfillService({ db, clock: () => upstream.now }).run();
    expect(backfill.summary).toMatchObject({
      duplicateOffersMergedCount: 0,
      linkUnitPriceChangesCount: 0,
    });
  });

  it("stores them on a database built from the D1 migrations, below D1's parameter limit", async () => {
    const sqlite = new Database(":memory:");
    const fakeD1 = createStrictFakeD1(sqlite);
    await fakeD1.exec!(readAllD1MigrationsSql());
    const offers = Array.from({ length: 30 }, (_, i) =>
      dairyOffer({ externalId: `mejeri-${i}`, totalPrice: 10 + i }),
    );
    const { sync, offerDtos } = setUp(
      offers,
      Object.fromEntries(offers.map((o) => [o.externalId, read(CREAM, MILK)])),
      { ...createD1Database(fakeD1), close: () => sqlite.close() },
    );
    await sync();

    const dtos = await offerDtos();
    expect(dtos).toHaveLength(30);
    for (const { totalPrice, products } of dtos) {
      expect(products.map((p) => p.unitPriceMin)).toEqual([totalPrice, totalPrice * 2]);
    }
  });

  it("adds the columns to a local database from before them, keeping its links", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-links-"));
    const file = path.join(dir, "test.db");
    try {
      const first = setUp([dairyOffer()], {}, createDatabase(file));
      await first.sync();
      for (const column of ["unit_price_min", "unit_price_max", "pack_size_display"]) {
        first.db.sqlite!.exec(`ALTER TABLE offer_products DROP COLUMN ${column}`);
      }
      openDbs.pop()!.close();

      const upgraded = setUp(
        [dairyOffer()],
        { mejeri: read(CREAM, MILK) },
        createDatabase(file),
      );
      expect(await upgraded.products()).toEqual(NONE_OWN);
      await upgraded.sync();
      expect(await upgraded.products()).toEqual(BOTH_OWN);
      openDbs.pop()!.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
