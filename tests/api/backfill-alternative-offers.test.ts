import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import {
  BackfillService,
  formatBackfillReportText,
} from "../../src/server/backfill/backfill-service.js";
import { runCliBackfill } from "../../src/server/cli/backfill.js";
import { runD1CliBackfill } from "../../src/server/cli/backfill-d1.js";
import { type AppDatabase, createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
import type {
  AliasRulesResponse,
  OffersResponse,
  ProductsResponse,
  ShoppingListResponse,
  WatchesResponse,
} from "../../src/shared/types.js";

/**
 * The backfill splits stored Alternative Offers the way sync does, and keeps
 * a combined Product that a Watch, Shopping List entry or Alias Rule points
 * at (#107, ADR-0010).
 */

const NOW = new Date("2026-11-30T10:00:00.000Z");
const SYNCED_AT = "2026-11-29T08:00:00.000Z";

const EMPTY_DATA_SOURCE: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

/** An Alternative Offer and the combined Product it is linked to. */
interface CombinedOffer {
  chainId: string;
  offerKey: string;
  productId: string;
  normalizedKey: string;
  title: string;
  brand: string | null;
  categoryId: string;
}

/** A combined Product, as sync made one for the whole "eller" title before #105. */
const COMBINED: readonly CombinedOffer[] = [
  {
    chainId: "netto",
    offerKey: "cola",
    productId: "prod:coca-cola-fanta",
    normalizedKey: "coca-cola-fanta",
    title: "Coca-Cola eller Fanta",
    brand: "Coca-Cola",
    categoryId: "drikkevarer",
  },
  {
    chainId: "rema-1000",
    offerKey: "beer",
    productId: "prod:tuborg-carlsberg-groen-pilsner",
    normalizedKey: "tuborg-carlsberg-groen-pilsner",
    title: "Tuborg Grøn eller Carlsberg Pilsner",
    brand: "Tuborg",
    categoryId: "oel-vin-og-spiritus",
  },
  {
    chainId: "lidl",
    offerKey: "pepsi",
    productId: "prod:pepsi-faxe-kondi",
    normalizedKey: "pepsi-faxe-kondi",
    title: "Pepsi eller Faxe Kondi",
    brand: "Pepsi",
    categoryId: "drikkevarer",
  },
];

function offerId(combined: CombinedOffer): string {
  return `${combined.chainId}:fake:${combined.chainId}-w49:${combined.offerKey}`;
}

/** One Alternative Offer, linked to its combined Product. */
function seedCombinedOffer(db: AppDatabase, combined: CombinedOffer): void {
  const sqlite = db.sqlite!;
  const circularId = `fake:${combined.chainId}-w49`;
  sqlite
    .prepare(
      `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from,
         valid_to, published_at, is_non_food, offer_count, raw_snapshot,
         first_synced_at, last_synced_at)
       VALUES (?, ?, 'fake', ?, 'Uge 49', '2026-11-28T23:00:00.000Z',
         '2026-12-05T22:59:59.000Z', '2026-11-25T10:00:00.000Z', 0, 1, '{}', ?, ?)`,
    )
    .run(circularId, combined.chainId, `${combined.chainId}-w49`, SYNCED_AT, SYNCED_AT);
  sqlite
    .prepare(
      `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      combined.productId,
      combined.title,
      combined.normalizedKey,
      combined.brand,
      combined.categoryId,
      SYNCED_AT,
      SYNCED_AT,
    );
  sqlite
    .prepare(
      `INSERT INTO offers (id, chain_id, circular_id, source, external_id, title,
         description, total_price, valid_from, valid_to, published_at,
         circular_page, is_non_food, category_id, brand,
         unit_price_min, unit_price_max, standard_unit, min_buy_quantity,
         pack_size_display, raw_snapshot, first_synced_at, last_synced_at)
       VALUES (?, ?, ?, 'fake', ?, ?, '1,5 l', 15, '2026-11-28T23:00:00.000Z',
         '2026-12-05T22:59:59.000Z', '2026-11-25T10:00:00.000Z', 1, 0, ?, ?,
         10, 10, 'l', 1, '1,5 l', '{}', ?, ?)`,
    )
    .run(
      offerId(combined),
      combined.chainId,
      circularId,
      combined.offerKey,
      combined.title,
      combined.categoryId,
      combined.brand,
      SYNCED_AT,
      SYNCED_AT,
    );
  sqlite
    .prepare(`INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)`)
    .run(offerId(combined), combined.productId);
}

/**
 * Three Alternative Offers, each linked to its combined Product. A Watch and
 * a Shopping List entry point at the Coca-Cola/Fanta Product, an Alias Rule
 * is keyed on the Tuborg/Carlsberg Product, and nothing points at the
 * Pepsi/Faxe Kondi Product.
 */
function seedCombinedProducts(db: AppDatabase): void {
  const sqlite = db.sqlite!;
  for (const combined of COMBINED) {
    seedCombinedOffer(db, combined);
  }

  sqlite
    .prepare(
      `INSERT INTO watches (name, target_type, target_product_id, condition_type,
         is_active, created_at, updated_at)
       VALUES ('Cola eller Fanta', 'product', 'prod:coca-cola-fanta', 'any', 1, ?, ?)`,
    )
    .run(SYNCED_AT, SYNCED_AT);
  sqlite
    .prepare(
      `INSERT INTO shopping_list_entries (kind, label, quantity, checked,
         selected_offer_id, product_id, category_id, created_at, updated_at)
       VALUES ('offer', 'Coca-Cola eller Fanta', 1, 0, ?, 'prod:coca-cola-fanta',
         'drikkevarer', ?, ?)`,
    )
    .run(offerId(COMBINED[0]!), SYNCED_AT, SYNCED_AT);
  sqlite
    .prepare(
      `INSERT INTO alias_rules (rule_type, match_scope, match_key, source_label,
         source_product_id, target_product_id, target_category_id, created_at, updated_at)
       VALUES ('category_reassignment', 'product_key', 'tuborg-carlsberg-groen-pilsner',
         'Tuborg Grøn eller Carlsberg Pilsner', 'prod:tuborg-carlsberg-groen-pilsner',
         'prod:tuborg-carlsberg-groen-pilsner', 'oel-vin-og-spiritus', ?, ?)`,
    )
    .run(SYNCED_AT, SYNCED_AT);
}

async function readThroughApi(db: AppDatabase) {
  const app = createApp({ db, dataSource: EMPTY_DATA_SOURCE, clock: () => NOW });
  const get = async <T>(url: string) => (await (await app.request(url)).json()) as T;
  const offersBody = await get<OffersResponse>("/api/offers?includeNonFood=true");
  const productNamesByOfferTitle = new Map<string, string[]>();
  for (const group of offersBody.groups) {
    for (const offer of [group.bestOffer, ...group.alternativeOffers]) {
      productNamesByOfferTitle.set(
        offer.title,
        offer.products.map((p) => p.name).sort(),
      );
    }
  }
  return {
    productNamesByOfferTitle,
    productIds: (await get<ProductsResponse>("/api/products")).products
      .map((p) => p.id)
      .sort(),
    watches: (await get<WatchesResponse>("/api/watches")).watches,
    shoppingList: (await get<ShoppingListResponse>("/api/shopping-list")).entries,
    aliasRules: (await get<AliasRulesResponse>("/api/alias-rules")).rules,
  };
}

describe("Backfill splits stored Alternative Offers (#107)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  function setup() {
    const db = createDatabase(":memory:");
    closables.push(db);
    seedCombinedProducts(db);
    return { db, service: new BackfillService({ db, clock: () => NOW }) };
  }

  it("a dry-run reports the split and every reference to a combined Product, and writes nothing", async () => {
    const { db, service } = setup();
    const before = await readThroughApi(db);

    const report = await service.run({ dryRun: true });

    expect(report.summary.alternativeOffersSplitCount).toBe(3);
    expect(report.summary.productsCreatedCount).toBe(6);
    expect(report.summary.combinedProductsDeletedCount).toBe(1);
    expect(report.combinedProductReferences.watches).toEqual([
      expect.objectContaining({
        name: "Cola eller Fanta",
        productId: "prod:coca-cola-fanta",
      }),
    ]);
    expect(report.combinedProductReferences.shoppingListEntries).toEqual([
      expect.objectContaining({
        label: "Coca-Cola eller Fanta",
        productId: "prod:coca-cola-fanta",
      }),
    ]);
    expect(report.combinedProductReferences.aliasRules).toEqual([
      expect.objectContaining({
        ruleType: "category_reassignment",
        matchScope: "product_key",
        matchKey: "tuborg-carlsberg-groen-pilsner",
        targetProductId: "prod:tuborg-carlsberg-groen-pilsner",
      }),
    ]);

    expect(await readThroughApi(db)).toEqual(before);
  });

  it("an apply splits the Offers and leaves what pointed at a combined Product pointing at it; a second apply changes nothing", async () => {
    const { db, service } = setup();

    await service.run({ dryRun: false });

    expect(db.sqlite.pragma("foreign_key_check")).toEqual([]);
    const after = await readThroughApi(db);
    expect(after.productNamesByOfferTitle).toEqual(
      new Map([
        ["Coca-Cola eller Fanta", ["Coca-Cola", "Fanta"]],
        ["Tuborg Grøn eller Carlsberg Pilsner", ["Carlsberg Pilsner", "Tuborg Grøn"]],
        ["Pepsi eller Faxe Kondi", ["Faxe Kondi", "Pepsi"]],
      ]),
    );
    expect(after.productIds).toContain("prod:coca-cola-fanta");
    expect(after.productIds).toContain("prod:tuborg-carlsberg-groen-pilsner");
    expect(after.productIds).not.toContain("prod:pepsi-faxe-kondi");
    expect(after.watches.map((w) => w.targetProductId)).toEqual([
      "prod:coca-cola-fanta",
    ]);
    expect(after.shoppingList.map((e) => e.productId)).toEqual([
      "prod:coca-cola-fanta",
    ]);
    expect(after.aliasRules).toEqual([
      expect.objectContaining({
        matchKey: "tuborg-carlsberg-groen-pilsner",
        targetProductId: "prod:tuborg-carlsberg-groen-pilsner",
      }),
    ]);

    const second = await service.run({ dryRun: false });
    expect(second.summary.hasChanges).toBe(false);
    expect(await readThroughApi(db)).toEqual(after);
  });

  it("a combined Product that only a Shopping List entry for its Offer points at survives a second apply", async () => {
    const { db, service } = setup();
    db.sqlite.exec("DELETE FROM watches");

    await service.run({ dryRun: false });
    const second = await service.run({ dryRun: false });

    expect(second.summary.hasChanges).toBe(false);
    const after = await readThroughApi(db);
    expect(after.productIds).toContain("prod:coca-cola-fanta");
    expect(after.shoppingList.map((e) => e.productId)).toEqual([
      "prod:coca-cola-fanta",
    ]);
  });

  it("splits a combined Product whose second alternative starts with a hyphen (#130)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    seedCombinedOffer(db, {
      chainId: "365discount",
      offerKey: "rose",
      productId: "prod:rose-kyllingebrystfilet-hele-laar",
      normalizedKey: "rose-kyllingebrystfilet-hele-laar",
      title: "Rose kyllingebrystfilet eller -hele lår",
      brand: null,
      categoryId: "koed-og-fjerkrae",
    });

    const report = await new BackfillService({ db, clock: () => NOW }).run({
      dryRun: false,
    });

    expect(report.summary.alternativeOffersSplitCount).toBe(1);
    expect((await readThroughApi(db)).productNamesByOfferTitle).toEqual(
      new Map([
        [
          "Rose kyllingebrystfilet eller -hele lår",
          ["Rose hele kyllingelår", "Rose kyllingebrystfilet"],
        ],
      ]),
    );
  });

  it("merges the Products of a Brand with and without its generic word (#168)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    for (const [chainId, title, normalizedKey] of [
      ["netto", "Tuborg", "tuborg"],
      ["rema-1000", "Tuborg øl", "tuborg-oel"],
    ] as const) {
      seedCombinedOffer(db, {
        chainId,
        offerKey: "beer",
        productId: `prod:${normalizedKey}`,
        normalizedKey,
        title,
        brand: "Tuborg",
        categoryId: "oel-vin-og-spiritus",
      });
    }
    const service = new BackfillService({ db, clock: () => NOW });

    await service.run({ dryRun: false });

    const after = await readThroughApi(db);
    expect(after.productIds).toEqual(["prod:tuborg"]);
    expect(after.productNamesByOfferTitle).toEqual(
      new Map([
        ["Tuborg", ["Tuborg"]],
        ["Tuborg øl", ["Tuborg"]],
      ]),
    );
    const second = await service.run({ dryRun: false });
    expect(second.summary.hasChanges).toBe(false);
    expect(await readThroughApi(db)).toEqual(after);
  });

  it("the local CLI and the D1 CLI report the same split", async () => {
    const local = createDatabase(":memory:");
    const remote = createDatabase(":memory:");
    closables.push(local, remote);
    seedCombinedProducts(local);
    seedCombinedProducts(remote);

    const localReport = await runCliBackfill({
      db: local,
      dryRun: true,
      clock: () => NOW,
      silent: true,
    });
    const d1Report = await runD1CliBackfill({
      accountId: "acc",
      databaseId: "db",
      apiToken: "tok",
      fetchImpl: d1HttpApiBackedBy(remote),
      dryRun: true,
      clock: () => NOW,
      silent: true,
    });

    expect(d1Report.summary).toEqual(localReport.summary);
    expect(d1Report.combinedProductReferences).toEqual(
      localReport.combinedProductReferences,
    );
  });

  it("the text report shows the split counts and lists each reference to a combined Product", async () => {
    const { service } = setup();

    const text = formatBackfillReportText(await service.run({ dryRun: true }));

    expect(text).toContain(
      "Alternative tilbud: 3 splittet, -1 kombinerede produkter slettet (tæller med i forældreløse)",
    );
    expect(text).toContain("Peger på kombinerede produkter (beholdes uden tilbud):");
    expect(text).toContain('  - Watch "Cola eller Fanta" -> prod:coca-cola-fanta');
    expect(text).toContain(
      '  - Indkøbsliste "Coca-Cola eller Fanta" -> prod:coca-cola-fanta',
    );
    expect(text).toContain(
      "  - Aliasregel category_reassignment product_key:tuborg-carlsberg-groen-pilsner -> prod:tuborg-carlsberg-groen-pilsner",
    );
  });
});

const WINE_OFFER_TITLE =
  "DOMAINE LEYRE-LOUP MORGON 2022, PORTO VALDOURO 10 YEARS OLD PORT ELLER MONT FERRUTX PLÀ I LLEVANT MALLORCA";

/**
 * A wine Alternative Offer split before #137: two of its alternatives'
 * Products are in the fallback food Category, one keyed with its vintage.
 */
function seedSplitWineOffer(db: AppDatabase): void {
  const sqlite = db.sqlite!;
  const products = [
    ["prod:domaine-leyre-loup-morgon-2022", "Domaine Leyre-loup Morgon 2022", "kolonial-og-konserves"],
    ["prod:porto-valdouro-10-years-old-port", "Porto Valdouro 10 Years Old Port", "oel-vin-og-spiritus"],
    ["prod:mont-ferrutx-pl-llevant-mallorca", "Mont Ferrutx Plà I Llevant Mallorca", "kolonial-og-konserves"],
  ] as const;
  const [[firstId, firstName, firstCategoryId]] = products;
  const wineOffer: CombinedOffer = {
    chainId: "meny",
    offerKey: "wine",
    productId: firstId,
    normalizedKey: firstId.replace(/^prod:/, ""),
    title: WINE_OFFER_TITLE,
    brand: null,
    categoryId: firstCategoryId,
  };
  seedCombinedOffer(db, wineOffer);
  sqlite
    .prepare(`UPDATE products SET name = ? WHERE id = ?`)
    .run(firstName, firstId);
  sqlite
    .prepare(
      `UPDATE offers SET category_id = 'oel-vin-og-spiritus', description = '75 cl.'
       WHERE id = ?`,
    )
    .run(offerId(wineOffer));
  for (const [id, name, categoryId] of products.slice(1)) {
    sqlite
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(id, name, id.replace(/^prod:/, ""), categoryId, SYNCED_AT, SYNCED_AT);
    sqlite
      .prepare(`INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)`)
      .run(offerId(wineOffer), id);
  }
}

describe("Backfill moves wine alternatives out of the fallback Category (#137)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  it("moves each alternative's Product to the wine Category, and keys a vintage wine without its year", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    seedSplitWineOffer(db);

    await new BackfillService({ db, clock: () => NOW }).run({ dryRun: false });

    const app = createApp({ db, dataSource: EMPTY_DATA_SOURCE, clock: () => NOW });
    const { products } = (await (
      await app.request("/api/products")
    ).json()) as ProductsResponse;
    expect(
      products.map((p) => [p.id, p.name, p.categoryId]).sort(),
    ).toEqual([
      // Its key changed (#92), so a new Product takes the vintage one's place.
      ["prod:domaine-leyre-loup-morgon", "Domaine Leyre-loup Morgon", "oel-vin-og-spiritus"],
      // Its key folds "Plà" to "pla" (#138), so a new Product takes its place too.
      ["prod:mont-ferrutx-pla-llevant-mallorca", "Mont Ferrutx Plà I Llevant Mallorca", "oel-vin-og-spiritus"],
      ["prod:porto-valdouro-10-years-old-port", "Porto Valdouro 10 Years Old Port", "oel-vin-og-spiritus"],
    ]);
    const second = await new BackfillService({ db, clock: () => NOW }).run({
      dryRun: false,
    });
    expect(second.summary.hasChanges).toBe(false);
  });
});

describe("Backfill moves an alternative no Category rule matches to its Offer's Category (#176)", () => {
  it("moves 'Tulip skiver' out of the fallback Category, and a second apply changes nothing", async () => {
    const db = createDatabase(":memory:");
    try {
      const tulip: CombinedOffer = {
        chainId: "lidl",
        offerKey: "tulip",
        productId: "prod:tulip-bacon-tern",
        normalizedKey: "tulip-bacon-tern",
        title: "TULIP Bacon i tern eller skiver",
        brand: "Tulip",
        categoryId: "koed-og-fjerkrae",
      };
      seedCombinedOffer(db, tulip);
      db.sqlite.exec(`
        INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
          VALUES ('prod:tulip-skiver', 'Tulip skiver', 'tulip-skiver', 'Tulip',
            'kolonial-og-konserves', '${SYNCED_AT}', '${SYNCED_AT}');
        INSERT INTO offer_products (offer_id, product_id)
          VALUES ('${offerId(tulip)}', 'prod:tulip-skiver');
      `);
      const service = new BackfillService({ db, clock: () => NOW });

      await service.run({ dryRun: false });

      expect(
        db.sqlite
          .prepare("SELECT category_id FROM products WHERE id = 'prod:tulip-skiver'")
          .get(),
      ).toEqual({ category_id: "koed-og-fjerkrae" });
      const second = await service.run({ dryRun: false });
      expect(second.summary.hasChanges).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("Backfill gives 'i tern' the text it shares (#159)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  it("links a stored Tulip Offer to 'Tulip bacon i skiver' and 'Tulip bacon i tern'", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const title = "Tulip bacon i skiver eller i tern";
    const tulip: CombinedOffer = {
      chainId: "365discount",
      offerKey: "tulip",
      productId: "prod:tulip-bacon-skiver",
      normalizedKey: "tulip-bacon-skiver",
      title,
      brand: "Tulip",
      categoryId: "koed-og-fjerkrae",
    };
    seedCombinedOffer(db, tulip);
    // As split before #159: the second alternative had lost "bacon".
    db.sqlite.exec(`
      UPDATE products SET name = 'Tulip bacon i skiver';
      INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
        VALUES ('prod:tulip-tern', 'Tulip i tern', 'tulip-tern', 'Tulip',
          'koed-og-fjerkrae', '${SYNCED_AT}', '${SYNCED_AT}');
      INSERT INTO offer_products (offer_id, product_id)
        VALUES ('${offerId(tulip)}', 'prod:tulip-tern');
    `);
    const service = new BackfillService({ db, clock: () => NOW });

    await service.run({ dryRun: false });

    expect((await readThroughApi(db)).productNamesByOfferTitle.get(title)).toEqual(
      ["Tulip bacon i skiver", "Tulip bacon i tern"],
    );
    const second = await service.run({ dryRun: true });
    expect(second.summary.hasChanges).toBe(false);
  });
});

describe("Backfill reports each Product whose Category changes (#159)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  /**
   * Products in the meat Category whose Offers' text gives only the fallback
   * Category, which the Offers are already in.
   */
  function setup(titles: ReadonlyArray<{ chainId: string; title: string; key: string }>) {
    const db = createDatabase(":memory:");
    closables.push(db);
    for (const { chainId, title, key } of titles) {
      seedCombinedOffer(db, {
        chainId,
        offerKey: key,
        productId: `prod:${key}`,
        normalizedKey: key,
        title,
        brand: null,
        categoryId: "koed-og-fjerkrae",
      });
    }
    db.sqlite.exec(
      "UPDATE offers SET category_id = 'kolonial-og-konserves', description = 'Pakke med 3'",
    );
    return new BackfillService({ db, clock: () => NOW });
  }

  const HYGGESAET = { chainId: "netto", title: "Hyggesæt", key: "hyggesaet" };
  const FESTPAKKE = { chainId: "meny", title: "Festpakke", key: "festpakke" };

  it.each([{ dryRun: true }, { dryRun: false }])(
    "names the Product with its old and new Category (dryRun: $dryRun)",
    async ({ dryRun }) => {
      const report = await setup([HYGGESAET]).run({ dryRun });

      expect(report.summary.categoryChangesCount).toBe(0);
      expect(report.summary.productCategoryChangesCount).toBe(1);
      expect(report.productCategoryChanges).toEqual([
        {
          productId: "prod:hyggesaet",
          productName: "Hyggesæt",
          beforeCategoryId: "koed-og-fjerkrae",
          afterCategoryId: "kolonial-og-konserves",
        },
      ]);
      expect(formatBackfillReportText(report)).toContain(
        "Produkter med ændret kategori (1):\n" +
          "  - Hyggesæt [prod:hyggesaet]: koed-og-fjerkrae -> kolonial-og-konserves",
      );
    },
  );

  it("lists every Product, also beyond maxExamples", async () => {
    const report = await setup([HYGGESAET, FESTPAKKE]).run({
      dryRun: true,
      maxExamples: 1,
    });

    expect(report.productCategoryChanges).toHaveLength(2);
    expect(formatBackfillReportText(report)).toContain(
      "Produkter med ændret kategori (2):",
    );
  });
});

/** A Cloudflare D1 HTTP API, as the D1 CLI calls it, over a local database. */
function d1HttpApiBackedBy(db: AppDatabase): typeof fetch {
  const sqlite = db.sqlite!;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      sql?: string;
      params?: unknown[];
      batch?: Array<{ sql: string; params?: unknown[] }>;
    };
    const execQuery = (sqlText: string, params: unknown[] = []) => {
      const stmt = sqlite.prepare(sqlText);
      if (url.endsWith("/raw")) {
        const rows = stmt.reader ? (stmt.raw(true).all(...params) as unknown[][]) : [];
        return { success: true, results: { rows }, meta: { changes: 0 } };
      }
      if (stmt.reader) {
        return { success: true, results: stmt.all(...params), meta: { changes: 0 } };
      }
      const info = stmt.run(...params);
      return { success: true, results: [], meta: { changes: info.changes } };
    };
    const result = body.batch
      ? sqlite.transaction(() =>
          body.batch!.map((item) => execQuery(item.sql, item.params ?? [])),
        )()
      : [execQuery(body.sql ?? "", body.params ?? [])];
    return new Response(JSON.stringify({ success: true, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}
