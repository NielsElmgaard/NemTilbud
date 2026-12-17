import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import { createD1Database } from "../../src/server/db/database.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import {
  offerColumns,
  oneLinkPerOffer,
  storedOfferProductLinks,
} from "../helpers/offer-product-links.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

const OFFER_PRODUCTS_MIGRATION = "0004_offer_products.sql";
const CLEAR_PRODUCT_ID_MIGRATION = "0005_clear_offers_product_id.sql";
const DROP_PRODUCT_ID_MIGRATION = "0006_drop_offers_product_id.sql";

/** The one Product an Offer links to. */
function productOf(sqlite: Database.Database, offerId: string): string {
  const links = storedOfferProductLinks(sqlite).filter((link) => link.offerId === offerId);
  expect(links).toHaveLength(1);
  return links[0]!.productId;
}

function hasTable(sqlite: Database.Database, name: string): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) !== undefined
  );
}

function insertCircular(sqlite: Database.Database): void {
  sqlite
    .prepare(
      `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from,
         valid_to, raw_snapshot, first_synced_at, last_synced_at)
       VALUES ('fake:netto-w49', 'netto', 'fake', 'netto-w49', 'Uge 49',
         '2026-11-30T00:00:00.000Z', '2026-12-06T23:59:59.000Z', '{}',
         '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    )
    .run();
}

function insertProduct(sqlite: Database.Database, id: string): void {
  sqlite
    .prepare(
      `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 'frugt-og-groent', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    )
    .run(id, id, id);
}

/** An Offer in a schema from before `offer_products`, linked through `offers.product_id`. */
function insertLegacyOffer(
  sqlite: Database.Database,
  id: string,
  productId: string | null,
): void {
  sqlite
    .prepare(
      `INSERT INTO offers (id, chain_id, circular_id, source, external_id, title,
         total_price, valid_from, valid_to, product_id, raw_snapshot,
         first_synced_at, last_synced_at)
       VALUES (?, 'netto', 'fake:netto-w49', 'fake', ?, ?, 10,
         '2026-11-30T00:00:00.000Z', '2026-12-06T23:59:59.000Z', ?, '{}',
         '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    )
    .run(id, id, id, productId);
}

/** An Offer linked to `productId` through `offer_products`. */
function insertOffer(
  sqlite: Database.Database,
  id: string,
  productId: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO offers (id, chain_id, circular_id, source, external_id, title,
         total_price, valid_from, valid_to, raw_snapshot,
         first_synced_at, last_synced_at)
       VALUES (?, 'netto', 'fake:netto-w49', 'fake', ?, ?, 10,
         '2026-11-30T00:00:00.000Z', '2026-12-06T23:59:59.000Z', '{}',
         '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    )
    .run(id, id, id);
  sqlite
    .prepare("INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)")
    .run(id, productId);
}

const WEEK_49_WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

function circular(chainExternalId: string): ExternalCircular {
  return {
    source: "fake",
    externalId: `${chainExternalId}-w49`,
    chainExternalId,
    label: "Uge 49",
    ...WEEK_49_WINDOW,
    isNonFood: false,
    offerCount: 0,
    rawSnapshot: { id: `${chainExternalId}-w49` },
  };
}

function offer(
  chainExternalId: string,
  externalId: string,
  title: string,
  totalPrice: number,
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description: "1 l",
    totalPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WEEK_49_WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

/** A data source whose Offers per Chain the test can change between syncs. */
function createMutableDataSource(
  offersByChain: Record<string, ExternalOffer[]>,
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds
        .filter((id) => offersByChain[id])
        .map((id) => circular(id));
    },
    async fetchOffers(circularExternalId: string) {
      const chainExternalId = circularExternalId.replace(/-w49$/, "");
      return offersByChain[chainExternalId] ?? [];
    },
  };
}

describe("offer_products as the only Offer→Product link (#102, #109)", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("fills one link per Offer with a Product, and none for an Offer without one, when the D1 migrations run over existing data, then clear and drop offers.product_id and keep the links", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    sqlite.pragma("foreign_keys = ON");
    const fakeD1 = createStrictFakeD1(sqlite);

    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name < OFFER_PRODUCTS_MIGRATION),
    );
    insertCircular(sqlite);
    insertProduct(sqlite, "product-milk");
    insertProduct(sqlite, "product-butter");
    insertLegacyOffer(sqlite, "offer-milk-a", "product-milk");
    insertLegacyOffer(sqlite, "offer-milk-b", "product-milk");
    insertLegacyOffer(sqlite, "offer-butter", "product-butter");
    insertLegacyOffer(sqlite, "offer-unmatched", null);
    const filledLinks = [
      { offerId: "offer-butter", productId: "product-butter" },
      { offerId: "offer-milk-a", productId: "product-milk" },
      { offerId: "offer-milk-b", productId: "product-milk" },
    ];

    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name === OFFER_PRODUCTS_MIGRATION),
    );
    expect(storedOfferProductLinks(sqlite)).toEqual(filledLinks);

    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name === CLEAR_PRODUCT_ID_MIGRATION),
    );
    expect(
      sqlite.prepare("SELECT COUNT(*) AS n FROM offers WHERE product_id IS NOT NULL").get(),
    ).toEqual({ n: 0 });
    expect(storedOfferProductLinks(sqlite)).toEqual(filledLinks);

    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name >= DROP_PRODUCT_ID_MIGRATION),
    );
    expect(offerColumns(sqlite)).not.toContain("product_id");
    expect(storedOfferProductLinks(sqlite)).toEqual(filledLinks);
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
  });

  it("merges Products on a D1 database whose Offers named them in offers.product_id before the D1 migrations cleared it", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    sqlite.pragma("foreign_keys = ON");
    const fakeD1 = createStrictFakeD1(sqlite);
    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name < CLEAR_PRODUCT_ID_MIGRATION),
    );
    insertCircular(sqlite);
    insertProduct(sqlite, "product-oat");
    insertProduct(sqlite, "product-oat-drink");
    insertLegacyOffer(sqlite, "offer-oat", "product-oat");
    insertLegacyOffer(sqlite, "offer-oat-drink", "product-oat-drink");
    sqlite.exec(
      `INSERT INTO offer_products (offer_id, product_id)
       SELECT id, product_id FROM offers WHERE product_id IS NOT NULL`,
    );
    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name >= CLEAR_PRODUCT_ID_MIGRATION),
    );
    const app = createApp({
      db: createD1Database(fakeD1),
      dataSource: createMutableDataSource({}),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    const res = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: "product-oat-drink",
        targetProductId: "product-oat",
      }),
    });

    expect(res.status).toBe(201);
    expect(storedOfferProductLinks(sqlite)).toEqual([
      { offerId: "offer-oat", productId: "product-oat" },
      { offerId: "offer-oat-drink", productId: "product-oat" },
    ]);
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
  });

  it.each([
    ["from before offer_products", (name: string) => name < OFFER_PRODUCTS_MIGRATION],
    ["with offer_products beside offers.product_id", (name: string) => name < CLEAR_PRODUCT_ID_MIGRATION],
  ] as const)(
    "opens an existing local database %s with offer_products as the only link and no offers.product_id",
    async (_label, migrationsBefore) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-offer-products-"));
      const dbPath = path.join(dir, "legacy.sqlite");
      try {
        const legacy = new Database(dbPath);
        legacy.pragma("foreign_keys = ON");
        await createStrictFakeD1(legacy).exec!(
          readAllD1MigrationsSql(migrationsBefore),
        );
        insertCircular(legacy);
        insertProduct(legacy, "product-milk");
        insertLegacyOffer(legacy, "offer-milk", "product-milk");
        insertLegacyOffer(legacy, "offer-unmatched", null);
        if (hasTable(legacy, "offer_products")) {
          legacy
            .prepare("INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)")
            .run("offer-milk", "product-milk");
        }
        legacy.close();

        const db = createDatabase(dbPath);
        closables.push(db);

        expect(offerColumns(db.sqlite)).not.toContain("product_id");
        expect(storedOfferProductLinks(db.sqlite)).toEqual([
          { offerId: "offer-milk", productId: "product-milk" },
        ]);
        expect(db.sqlite.pragma("foreign_key_check")).toEqual([]);
      } finally {
        while (closables.length > 0) {
          closables.pop()?.close();
        }
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("links each Offer to one Product through a sync that adds Offers and one that moves an Offer to another Product", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const offersByChain: Record<string, ExternalOffer[]> = {
      "rema-1000": [
        offer("rema-1000", "rema-milk", "Arla Letmælk", 12),
        offer("rema-1000", "rema-oat", "Oatly iKaffe", 15),
      ],
      netto: [offer("netto", "netto-milk", "Arla Letmælk", 11)],
    };
    const app = createApp({
      db,
      dataSource: createMutableDataSource(offersByChain),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    const afterFirstSync = oneLinkPerOffer(db.sqlite);
    expect(afterFirstSync).toHaveLength(3);

    offersByChain["rema-1000"] = [
      offer("rema-1000", "rema-milk", "Arla Letmælk", 12),
      offer("rema-1000", "rema-oat", "Naturli Havredrik", 15),
    ];
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    expect(oneLinkPerOffer(db.sqlite)).toHaveLength(3);
    expect(storedOfferProductLinks(db.sqlite)).not.toEqual(afterFirstSync);
  });

  it("moves an Offer's link when an Alias Rule merges Products and when one reassigns an Offer to another Product", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const app = createApp({
      db,
      dataSource: createMutableDataSource({
        "rema-1000": [
          offer("rema-1000", "rema-oat", "Oatly iKaffe", 15),
          offer("rema-1000", "rema-milk", "Arla Letmælk", 12),
        ],
        netto: [
          offer("netto", "netto-oat", "Naturli Havredrik", 14),
          offer("netto", "netto-juice", "Rynkeby Appelsinjuice", 20),
        ],
      }),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    const remaOat = "rema-1000:fake:rema-1000-w49:rema-oat";
    const nettoOat = "netto:fake:netto-w49:netto-oat";
    const nettoJuice = "netto:fake:netto-w49:netto-juice";
    const remaMilk = "rema-1000:fake:rema-1000-w49:rema-milk";

    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: productOf(db.sqlite, nettoOat),
        targetProductId: productOf(db.sqlite, remaOat),
      }),
    });
    expect(mergeRes.status).toBe(201);
    expect(productOf(db.sqlite, nettoOat)).toBe(productOf(db.sqlite, remaOat));
    oneLinkPerOffer(db.sqlite);

    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: nettoJuice,
        targetProductId: productOf(db.sqlite, remaMilk),
      }),
    });
    expect(reassignRes.status).toBe(201);
    expect(productOf(db.sqlite, nettoJuice)).toBe(productOf(db.sqlite, remaMilk));
    expect(oneLinkPerOffer(db.sqlite)).toHaveLength(4);
  });

  it("moves an Offer's link when a local backfill moves the Offer to another Product", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const clock = () => new Date("2026-11-30T10:00:00.000Z");
    const app = createApp({
      db,
      dataSource: createMutableDataSource({
        "rema-1000": [
          offer("rema-1000", "rema-milk", "Arla Letmælk", 12),
          offer("rema-1000", "rema-oat", "Oatly iKaffe", 15),
        ],
      }),
      clock,
    });
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    // A legacy row linked to the wrong Product.
    const remaOat = "rema-1000:fake:rema-1000-w49:rema-oat";
    const remaMilk = "rema-1000:fake:rema-1000-w49:rema-milk";
    db.sqlite
      .prepare("UPDATE offer_products SET product_id = ? WHERE offer_id = ?")
      .run(productOf(db.sqlite, remaMilk), remaOat);
    const legacyLinks = oneLinkPerOffer(db.sqlite);

    const report = await new BackfillService({ db, clock }).run({
      dryRun: false,
    });

    expect(report.summary.hasChanges).toBe(true);
    expect(oneLinkPerOffer(db.sqlite)).toHaveLength(2);
    expect(storedOfferProductLinks(db.sqlite)).not.toEqual(legacyLinks);
  });

  it.each([
    ["the local SQLite schema", "local"],
    ["the D1 migrations", "d1"],
  ] as const)(
    "removes an Offer's and a Product's link rows when they are deleted, without deleting Alias Rules that only name the Product as their source, in %s",
    async (_label, schemaSource) => {
      let sqlite: Database.Database;
      if (schemaSource === "local") {
        const db = createDatabase(":memory:");
        closables.push(db);
        sqlite = db.sqlite;
      } else {
        sqlite = new Database(":memory:");
        closables.push(sqlite);
        sqlite.pragma("foreign_keys = ON");
        await createStrictFakeD1(sqlite).exec!(readAllD1MigrationsSql());
      }
      insertCircular(sqlite);
      insertProduct(sqlite, "product-milk");
      insertProduct(sqlite, "product-butter");
      insertOffer(sqlite, "offer-milk", "product-milk");
      insertOffer(sqlite, "offer-butter", "product-butter");
      sqlite
        .prepare(
          `INSERT INTO alias_rules (rule_type, match_scope, match_key, source_label,
             source_product_id, target_product_id, created_at, updated_at)
           VALUES ('product_merge', 'product_key', 'smoer', 'Smør', 'product-butter',
             'product-milk', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
        )
        .run();

      sqlite.prepare("DELETE FROM offers WHERE id = 'offer-milk'").run();
      expect(storedOfferProductLinks(sqlite)).toEqual([
        { offerId: "offer-butter", productId: "product-butter" },
      ]);

      sqlite.prepare("DELETE FROM products WHERE id = 'product-butter'").run();
      expect(storedOfferProductLinks(sqlite)).toEqual([]);
      expect(
        sqlite.prepare("SELECT match_key AS matchKey FROM alias_rules").all(),
      ).toEqual([{ matchKey: "smoer" }]);
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    },
  );

  it("removes the link of a duplicate Offer that a sync merges away", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const app = createApp({
      db,
      dataSource: createMutableDataSource({
        "rema-1000": [offer("rema-1000", "rema-milk", "Arla Letmælk", 12)],
      }),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    // A stored duplicate of the same promotion under another external id.
    const remaMilk = "rema-1000:fake:rema-1000-w49:rema-milk";
    const duplicate = "rema-1000:fake:rema-1000-w49:rema-milk-copy";
    const columns = (
      db.sqlite.prepare("PRAGMA table_info(offers)").all() as Array<{ name: string }>
    )
      .map((col) => col.name)
      .filter((name) => name !== "id" && name !== "external_id");
    db.sqlite
      .prepare(
        `INSERT INTO offers (id, external_id, ${columns.join(", ")})
         SELECT ?, 'rema-milk-copy', ${columns.join(", ")} FROM offers WHERE id = ?`,
      )
      .run(duplicate, remaMilk);
    db.sqlite
      .prepare(
        "INSERT INTO offer_products (offer_id, product_id) SELECT ?, product_id FROM offer_products WHERE offer_id = ?",
      )
      .run(duplicate, remaMilk);
    expect(storedOfferProductLinks(db.sqlite)).toHaveLength(2);

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    expect(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM offers").get(),
    ).toEqual({ n: 1 });
    expect(oneLinkPerOffer(db.sqlite)).toHaveLength(1);
  });
});
