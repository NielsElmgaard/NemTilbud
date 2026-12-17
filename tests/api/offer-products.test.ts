import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import {
  expectedOfferProductLinks,
  storedOfferProductLinks,
} from "../helpers/offer-product-links.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

const OFFER_PRODUCTS_MIGRATION = "0004_offer_products.sql";

const storedLinks = storedOfferProductLinks;
const expectedLinks = expectedOfferProductLinks;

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

function insertOffer(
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

describe("offer_products link table beside offers.product_id (#102)", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("fills one link per Offer with a Product, and none for an Offer without one, when the D1 migration runs over existing data", async () => {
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
    insertOffer(sqlite, "offer-milk-a", "product-milk");
    insertOffer(sqlite, "offer-milk-b", "product-milk");
    insertOffer(sqlite, "offer-butter", "product-butter");
    insertOffer(sqlite, "offer-unmatched", null);

    await fakeD1.exec!(
      readAllD1MigrationsSql((name) => name >= OFFER_PRODUCTS_MIGRATION),
    );

    expect(storedLinks(sqlite)).toEqual([
      { offerId: "offer-butter", productId: "product-butter" },
      { offerId: "offer-milk-a", productId: "product-milk" },
      { offerId: "offer-milk-b", productId: "product-milk" },
    ]);
    expect(storedLinks(sqlite)).toEqual(expectedLinks(sqlite));
  });

  it("keeps offer_products in step with offers.product_id through a sync that adds Offers and one that moves an Offer to another Product", async () => {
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
    const afterFirstSync = storedLinks(db.sqlite);
    expect(afterFirstSync).toHaveLength(3);
    expect(afterFirstSync).toEqual(expectedLinks(db.sqlite));

    offersByChain["rema-1000"] = [
      offer("rema-1000", "rema-milk", "Arla Letmælk", 12),
      offer("rema-1000", "rema-oat", "Naturli Havredrik", 15),
    ];
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    expect(storedLinks(db.sqlite)).toHaveLength(3);
    expect(storedLinks(db.sqlite)).not.toEqual(afterFirstSync);
    expect(storedLinks(db.sqlite)).toEqual(expectedLinks(db.sqlite));
  });

  it("keeps offer_products in step with offers.product_id when an Alias Rule merges Products and when one reassigns an Offer to another Product", async () => {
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

    const productOf = (offerId: string) =>
      (
        db.sqlite
          .prepare("SELECT product_id AS productId FROM offers WHERE id = ?")
          .get(offerId) as { productId: string }
      ).productId;
    const remaOat = "rema-1000:fake:rema-1000-w49:rema-oat";
    const nettoOat = "netto:fake:netto-w49:netto-oat";
    const nettoJuice = "netto:fake:netto-w49:netto-juice";
    const remaMilk = "rema-1000:fake:rema-1000-w49:rema-milk";

    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: productOf(nettoOat),
        targetProductId: productOf(remaOat),
      }),
    });
    expect(mergeRes.status).toBe(201);
    expect(productOf(nettoOat)).toBe(productOf(remaOat));
    expect(storedLinks(db.sqlite)).toEqual(expectedLinks(db.sqlite));

    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: nettoJuice,
        targetProductId: productOf(remaMilk),
      }),
    });
    expect(reassignRes.status).toBe(201);
    expect(productOf(nettoJuice)).toBe(productOf(remaMilk));
    expect(storedLinks(db.sqlite)).toHaveLength(4);
    expect(storedLinks(db.sqlite)).toEqual(expectedLinks(db.sqlite));
  });

  it("keeps offer_products in step with offers.product_id when a local backfill moves an Offer to another Product", async () => {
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

    // A legacy row matched to the wrong Product, with its link in step.
    const remaOat = "rema-1000:fake:rema-1000-w49:rema-oat";
    const remaMilk = "rema-1000:fake:rema-1000-w49:rema-milk";
    db.sqlite
      .prepare(
        "UPDATE offers SET product_id = (SELECT product_id FROM offers WHERE id = ?) WHERE id = ?",
      )
      .run(remaMilk, remaOat);
    db.sqlite
      .prepare(
        "UPDATE offer_products SET product_id = (SELECT product_id FROM offers WHERE id = ?) WHERE offer_id = ?",
      )
      .run(remaMilk, remaOat);
    const legacyLinks = storedLinks(db.sqlite);
    expect(legacyLinks).toEqual(expectedLinks(db.sqlite));

    const report = await new BackfillService({ db, clock }).run({
      dryRun: false,
    });

    expect(report.summary.hasChanges).toBe(true);
    expect(storedLinks(db.sqlite)).toHaveLength(2);
    expect(storedLinks(db.sqlite)).not.toEqual(legacyLinks);
    expect(storedLinks(db.sqlite)).toEqual(expectedLinks(db.sqlite));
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
      const insertLink = sqlite.prepare(
        "INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)",
      );
      insertLink.run("offer-milk", "product-milk");
      insertLink.run("offer-butter", "product-butter");
      sqlite
        .prepare(
          `INSERT INTO alias_rules (rule_type, match_scope, match_key, source_label,
             source_product_id, target_product_id, created_at, updated_at)
           VALUES ('product_merge', 'product_key', 'smoer', 'Smør', 'product-butter',
             'product-milk', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
        )
        .run();

      sqlite.prepare("DELETE FROM offers WHERE id = 'offer-milk'").run();
      expect(storedLinks(sqlite)).toEqual([
        { offerId: "offer-butter", productId: "product-butter" },
      ]);

      // A Product loses its Offers before it is deleted; its link must go too.
      sqlite
        .prepare("UPDATE offers SET product_id = NULL WHERE id = 'offer-butter'")
        .run();
      sqlite.prepare("DELETE FROM products WHERE id = 'product-butter'").run();
      expect(storedLinks(sqlite)).toEqual([]);
      expect(
        sqlite.prepare("SELECT match_key AS matchKey FROM alias_rules").all(),
      ).toEqual([{ matchKey: "smoer" }]);
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    },
  );

  it("removes the link of a duplicate Offer that a sync merges away, keeping offer_products in step with offers.product_id", async () => {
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
        "INSERT INTO offer_products (offer_id, product_id) SELECT ?, product_id FROM offers WHERE id = ?",
      )
      .run(duplicate, remaMilk);
    expect(storedLinks(db.sqlite)).toHaveLength(2);

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    expect(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM offers").get(),
    ).toEqual({ n: 1 });
    expect(storedLinks(db.sqlite)).toHaveLength(1);
    expect(storedLinks(db.sqlite)).toEqual(expectedLinks(db.sqlite));
  });
});
