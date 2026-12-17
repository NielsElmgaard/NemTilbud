import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import { insertOffersWithProduct } from "../helpers/offer-product-links.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import {
  DeterministicOfferClassifier,
  type OfferClassifier,
} from "../../src/server/matching/offer-classifier.js";
import { normalizeUnitPrice } from "../../src/server/normalization/unit-price.js";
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

describe("NemTilbud Ticket #3 HTTP API + SQLite seam", () => {
  it("persists default active Chains and non-food preference via GET/PATCH /api/settings", async () => {
    const db = createDatabase(":memory:");
    const app = createApp({
      db,
      dataSource: createFakeDataSource({}, {}),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const initialRes = await app.request("/api/settings");
    expect(initialRes.status).toBe(200);
    const initialBody = (await initialRes.json()) as {
      defaultChainIds: string[];
      includeNonFood: boolean;
      tripPlanPriorityMode: string;
      tripPlanMaxChains: number;
    };

    expect(initialBody.defaultChainIds).toEqual([
      "rema-1000",
      "netto",
      "lidl",
      "meny",
      "365discount",
    ]);
    expect(initialBody.includeNonFood).toBe(false);

    const patchRes = await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        defaultChainIds: ["rema-1000", "netto"],
        includeNonFood: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchedBody = (await patchRes.json()) as {
      defaultChainIds: string[];
      includeNonFood: boolean;
    };
    expect(patchedBody.defaultChainIds).toEqual(["rema-1000", "netto"]);
    expect(patchedBody.includeNonFood).toBe(true);

    // Verify persisted on subsequent GET
    const persistedRes = await app.request("/api/settings");
    expect(persistedRes.status).toBe(200);
    const persistedBody = (await persistedRes.json()) as {
      defaultChainIds: string[];
      includeNonFood: boolean;
    };
    expect(persistedBody.defaultChainIds).toEqual(["rema-1000", "netto"]);
    expect(persistedBody.includeNonFood).toBe(true);

    // Rejects unknown chain IDs
    const invalidRes = await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        defaultChainIds: ["unknown-chain"],
      }),
    });
    expect(invalidRes.status).toBe(400);

    // Rejects empty defaultChainIds
    const emptyRes = await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        defaultChainIds: [],
      }),
    });
    expect(emptyRes.status).toBe(400);

    db.close();
  });

  it("idempotently upgrades an existing pre-#3 SQLite file database with new tables and offer columns", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-upgrade-"));
    const tmpPath = path.join(tmpDir, "legacy.db");
    try {
      const legacySqlite = new Database(tmpPath);
    legacySqlite.exec(`
      CREATE TABLE chains (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        external_id TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        logo_url TEXT,
        is_active_by_default INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE circulars (
        id TEXT PRIMARY KEY,
        chain_id TEXT NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        label TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        published_at TEXT,
        is_non_food INTEGER NOT NULL DEFAULT 0,
        offer_count INTEGER NOT NULL DEFAULT 0,
        raw_snapshot TEXT NOT NULL,
        first_synced_at TEXT NOT NULL,
        last_synced_at TEXT NOT NULL
      );
      CREATE TABLE offers (
        id TEXT PRIMARY KEY,
        chain_id TEXT NOT NULL,
        circular_id TEXT NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        total_price REAL NOT NULL,
        pre_price REAL,
        currency TEXT NOT NULL DEFAULT 'DKK',
        image_url TEXT,
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        published_at TEXT,
        circular_page INTEGER,
        is_non_food INTEGER NOT NULL DEFAULT 0,
        raw_quantity_json TEXT,
        raw_snapshot TEXT NOT NULL,
        first_synced_at TEXT NOT NULL,
        last_synced_at TEXT NOT NULL
      );
    `);
    legacySqlite.close();

    const upgraded = createDatabase(tmpPath);
    const columns = upgraded.sqlite
      .prepare("PRAGMA table_info(offers)")
      .all() as Array<{ name: string }>;
    const columnNames = columns.map((col) => col.name);

    expect(columnNames).toEqual(
      expect.arrayContaining([
        "category_id",
        "brand",
        "unit_price_min",
        "unit_price_max",
        "standard_unit",
        "min_buy_quantity",
        "pack_size_display",
      ]),
    );

    const tables = upgraded.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(["products", "app_settings"]),
    );

    upgraded.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("normalizes Unit Price across multipacks, explicit comparison prices, size ranges, multi-buy, purchase-limit noise, and missing sizes", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circular: ExternalCircular = {
      source: "fake",
      externalId: "w49-unit-prices",
      chainExternalId: "rema-1000",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T11:00:00.000Z",
      isNonFood: false,
      offerCount: 9,
      rawSnapshot: { id: "w49-unit-prices" },
    };

    const baseOffer = {
      source: "fake",
      circularExternalId: "w49-unit-prices",
      chainExternalId: "rema-1000",
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T11:00:00.000Z",
      circularPage: 1,
    };

    const offersFixture: ExternalOffer[] = [
      {
        ...baseOffer,
        externalId: "multipack-explicit",
        title: "Faxe Kondi eller Pepsi Max",
        description:
          "Sælges i hele forpakninger\nMaks. 6 pakker pr. kunde\n24 x 33 cl. Literpris 8,21 + pant. 1 pakke.",
        totalPrice: 65,
        rawQuantity: {
          unitSymbol: "cl",
          siUnitSymbol: "l",
          siFactor: 0.01,
          sizeFrom: 33,
          sizeTo: 33,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: 6,
        },
        rawSnapshot: { id: "multipack-explicit" },
      },
      {
        ...baseOffer,
        externalId: "multipack-no-explicit",
        title: "Tuborg Classic",
        description: "24 x 33 cl",
        totalPrice: 89,
        rawQuantity: {
          unitSymbol: "cl",
          siUnitSymbol: "l",
          siFactor: 0.01,
          sizeFrom: 33,
          sizeTo: 33,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
        rawSnapshot: { id: "multipack-no-explicit" },
      },
      {
        ...baseOffer,
        externalId: "multipack-compact",
        title: "Zendium Tandpasta",
        description: "2x50 ml\n290.00 pr. liter",
        totalPrice: 29,
        rawQuantity: {
          unitSymbol: "ml",
          siUnitSymbol: "l",
          siFactor: 0.001,
          sizeFrom: 50,
          sizeTo: 50,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
        rawSnapshot: { id: "multipack-compact" },
      },
      {
        ...baseOffer,
        externalId: "half-kg-limit-noise",
        title: "REMA 1000 Dansk ovnklar flæskesteg",
        description:
          "PR. ½ KG\nVed køb af flere end 2 stk. pr. dag er prisen 3995 pr. ½ kg\nPartivare. 13.90 pr. kg",
        totalPrice: 6.95,
        rawQuantity: {
          unitSymbol: "kg",
          siUnitSymbol: "kg",
          siFactor: 1,
          sizeFrom: 0.5,
          sizeTo: 0.5,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: 2,
        },
        rawSnapshot: { id: "half-kg-limit-noise" },
      },
      {
        ...baseOffer,
        externalId: "kaergaarden-limit-noise",
        title: "Kærgården",
        description:
          "200 g\n50.00 pr. kg\nVed køb af flere end 6 stk. pr. variant pr. dag er prisen op til 24.95 pr. stk.",
        totalPrice: 10,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 200,
          sizeTo: 200,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: 6,
        },
        rawSnapshot: { id: "kaergaarden-limit-noise" },
      },
      {
        ...baseOffer,
        externalId: "size-range",
        title: "Kohberg Velsmag",
        description: "380–600 g\nPr. kg max. 26,32",
        totalPrice: 10,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 380,
          sizeTo: 600,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        },
        rawSnapshot: { id: "size-range" },
      },
      {
        ...baseOffer,
        externalId: "multibuy-stk",
        title: "Avocado",
        description: "3 for 30 kr.",
        totalPrice: 30,
        rawQuantity: null,
        rawSnapshot: { id: "multibuy-stk" },
      },
      {
        ...baseOffer,
        externalId: "multibuy-weight",
        title: "Arla Yoghurt",
        description: "3 for 30 kr. 500 g",
        totalPrice: 30,
        rawQuantity: {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: 500,
          sizeTo: 500,
          piecesFrom: 3,
          piecesTo: 3,
          piecesMin: 3,
          piecesMax: null,
        },
        rawSnapshot: { id: "multibuy-weight" },
      },
      {
        ...baseOffer,
        externalId: "missing-size",
        title: "Diverse julepynt",
        description: "Flere varianter",
        totalPrice: 25,
        rawQuantity: null,
        rawSnapshot: { id: "missing-size" },
      },
      {
        ...baseOffer,
        externalId: "multipack-pieces-from",
        title: "Coca-Cola 6-pak",
        description: "33 cl dåser",
        totalPrice: 30,
        rawQuantity: {
          unitSymbol: "cl",
          siUnitSymbol: "l",
          siFactor: 0.01,
          sizeFrom: 33,
          sizeTo: 33,
          piecesFrom: 6,
          piecesTo: 6,
          piecesMin: null,
          piecesMax: null,
        },
        rawSnapshot: { id: "multipack-pieces-from" },
      },
      {
        ...baseOffer,
        externalId: "multibuy-pieces-min",
        title: "Arla Koldskål",
        description: "1 l",
        totalPrice: 24,
        rawQuantity: {
          unitSymbol: "l",
          siUnitSymbol: "l",
          siFactor: 1,
          sizeFrom: 1,
          sizeTo: 1,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: 2,
          piecesMax: null,
        },
        rawSnapshot: { id: "multibuy-pieces-min" },
      },
    ];

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        { "rema-1000": [circular] },
        { "w49-unit-prices": offersFixture },
      ),
      clock: () => now,
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const offersRes = await app.request("/api/offers");
    expect(offersRes.status).toBe(200);
    const body = (await offersRes.json()) as OffersResponse;
    const allOffers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    const byExtId = new Map(allOffers.map((o) => [o.externalId, o]));

    expect(byExtId.get("multipack-explicit")).toMatchObject({
      unitPriceMin: 8.21,
      unitPriceMax: 8.21,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "24 x 33 cl",
    });

    expect(byExtId.get("multipack-no-explicit")).toMatchObject({
      unitPriceMin: 11.24,
      unitPriceMax: 11.24,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "24 x 33 cl",
    });

    expect(byExtId.get("multipack-compact")).toMatchObject({
      unitPriceMin: 290,
      unitPriceMax: 290,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "2 x 50 ml",
    });

    expect(byExtId.get("half-kg-limit-noise")).toMatchObject({
      unitPriceMin: 13.9,
      unitPriceMax: 13.9,
      standardUnit: "kg",
      minBuyQuantity: 1,
    });

    expect(byExtId.get("kaergaarden-limit-noise")).toMatchObject({
      unitPriceMin: 50,
      unitPriceMax: 50,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "200 g",
    });

    expect(byExtId.get("size-range")).toMatchObject({
      unitPriceMin: 16.67,
      unitPriceMax: 26.32,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "380–600 g",
    });

    expect(byExtId.get("multibuy-stk")).toMatchObject({
      totalPrice: 30,
      unitPriceMin: 10,
      unitPriceMax: 10,
      standardUnit: "stk",
      minBuyQuantity: 3,
    });

    expect(byExtId.get("multibuy-weight")).toMatchObject({
      totalPrice: 30,
      unitPriceMin: 20,
      unitPriceMax: 20,
      standardUnit: "kg",
      minBuyQuantity: 3,
    });

    expect(byExtId.get("missing-size")).toMatchObject({
      totalPrice: 25,
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
      minBuyQuantity: 1,
    });

    expect(byExtId.get("multipack-pieces-from")).toMatchObject({
      totalPrice: 30,
      unitPriceMin: 15.15,
      unitPriceMax: 15.15,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "6 x 33 cl",
    });

    expect(byExtId.get("multibuy-pieces-min")).toMatchObject({
      totalPrice: 24,
      unitPriceMin: 12,
      unitPriceMax: 12,
      standardUnit: "l",
      minBuyQuantity: 2,
    });

    db.close();
  });

  it("deterministically matches Products across pack sizes and Chains, collapses to cheapest Unit Price, and supports filtering, time windows, and sorting", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "REMA Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: false,
          offerCount: 3,
          rawSnapshot: { id: "rema-w49" },
        },
        {
          source: "fake",
          externalId: "rema-w50",
          chainExternalId: "rema-1000",
          label: "REMA Uge 50",
          validFrom: "2026-12-05T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-29T11:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "rema-w50" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w49",
          chainExternalId: "netto",
          label: "Netto Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "netto-w49" },
        },
        {
          source: "fake",
          externalId: "netto-w49-nonfood",
          chainExternalId: "netto",
          label: "Netto Uge 49 Nonfood",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: true,
          offerCount: 1,
          rawSnapshot: { id: "netto-w49-nonfood" },
        },
      ],
      "lidl": [
        {
          source: "fake",
          externalId: "lidl-w49",
          chainExternalId: "lidl",
          label: "Lidl Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "lidl-w49" },
        },
      ],
    };

    const currentWindow = {
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T11:00:00.000Z",
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        {
          source: "fake",
          externalId: "rema-lurpak",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør",
          description: "200 g",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 1,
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
          rawSnapshot: { id: "rema-lurpak" },
        },
        {
          source: "fake",
          externalId: "rema-eggs",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "HENRIETTELUND Skrabeæg",
          description: "10 stk. Stk. pris 1,80",
          totalPrice: 18,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 4,
          rawQuantity: {
            unitSymbol: "pcs",
            siUnitSymbol: "pcs",
            siFactor: 1,
            sizeFrom: 10,
            sizeTo: 10,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: { id: "rema-eggs" },
        },
        {
          source: "fake",
          externalId: "rema-midweek-kaergaarden",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Kærgården",
          description: "200 g. Gælder fra torsdag.",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-03T00:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 27,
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
          rawSnapshot: { id: "rema-midweek-kaergaarden" },
        },
      ],
      "rema-w50": [
        {
          source: "fake",
          externalId: "rema-w50-milk",
          circularExternalId: "rema-w50",
          chainExternalId: "rema-1000",
          title: "Arla Letmælk",
          description: "1 liter",
          totalPrice: 9,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-05T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-29T11:00:00.000Z",
          circularPage: 2,
          rawQuantity: {
            unitSymbol: "l",
            siUnitSymbol: "l",
            siFactor: 1,
            sizeFrom: 1,
            sizeTo: 1,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: { id: "rema-w50-milk" },
        },
      ],
      "netto-w49": [
        {
          source: "fake",
          externalId: "netto-lurpak-250g",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "LURPAK Smør 250 g",
          description: "250 g. Pr. kg 54,00",
          totalPrice: 13.5,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 1,
          rawQuantity: {
            unitSymbol: "g",
            siUnitSymbol: "kg",
            siFactor: 0.001,
            sizeFrom: 250,
            sizeTo: 250,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: { id: "netto-lurpak-250g" },
        },
        {
          source: "fake",
          externalId: "netto-kohberg",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Kohberg Velsmag Rugbrød",
          description: "500 g. Sprødt kernebrød",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 5,
          rawQuantity: {
            unitSymbol: "g",
            siUnitSymbol: "kg",
            siFactor: 0.001,
            sizeFrom: 500,
            sizeTo: 500,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: { id: "netto-kohberg" },
        },
      ],
      "netto-w49-nonfood": [
        {
          source: "fake",
          externalId: "netto-nonfood-lys",
          circularExternalId: "netto-w49-nonfood",
          chainExternalId: "netto",
          title: "Kronelys",
          description: "Assorterede farver",
          totalPrice: 25,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 3,
          rawQuantity: null,
          rawSnapshot: { id: "netto-nonfood-lys" },
        },
      ],
      "lidl-w49": [
        {
          source: "fake",
          externalId: "lidl-lurpak",
          circularExternalId: "lidl-w49",
          chainExternalId: "lidl",
          title: "Lurpak smør",
          description: "200 g",
          totalPrice: 15,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 2,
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
          rawSnapshot: { id: "lidl-lurpak" },
        },
        {
          source: "fake",
          externalId: "lidl-bananer",
          circularExternalId: "lidl-w49",
          chainExternalId: "lidl",
          title: "Økologiske Bananer",
          description: "1 kg",
          totalPrice: 14,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          ...currentWindow,
          circularPage: 1,
          rawQuantity: {
            unitSymbol: "kg",
            siUnitSymbol: "kg",
            siFactor: 1,
            sizeFrom: 1,
            sizeTo: 1,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: { id: "lidl-bananer" },
        },
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(circularsByChain, offersByCircular),
      clock: () => now,
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    // 1. Cross-chain collapsing for Lurpak Smør across 200g & 250g packs (sorted by category by default)
    const unifiedRes = await app.request(
      "/api/offers?window=current&includeNonFood=false&sort=category",
    );
    expect(unifiedRes.status).toBe(200);
    const unifiedBody = (await unifiedRes.json()) as {
      groups: Array<{
        productId: string;
        productName: string;
        brand: string | null;
        categoryId: string;
        categoryName: string;
        offerCount: number;
        chainCount: number;
        bestOffer: {
          chainId: string;
          chainName: string;
          totalPrice: number;
          unitPriceMin: number | null;
          packSizeDisplay: string | null;
        };
        alternativeOffers: Array<{
          chainId: string;
          chainName: string;
          totalPrice: number;
          unitPriceMin: number | null;
        }>;
      }>;
    };

    // 4 canonical food products in current window: Bananer (frugt-og-groent), Kohberg (broed), Lurpak (smoer), Skrabeæg (aeg)
    expect(unifiedBody.groups).toHaveLength(4);
    expect(unifiedBody.groups.map((g) => g.categoryId)).toEqual([
      "frugt-og-groent",
      "broed-og-bagvaerk",
      "smoer-og-blandingsprodukter",
      "skrabeaeg-og-aeg",
    ]);

    const lurpakGroup = unifiedBody.groups.find(
      (g) => g.categoryId === "smoer-og-blandingsprodukter",
    );
    expect(lurpakGroup).toBeDefined();
    expect(lurpakGroup?.brand).toBe("Lurpak");
    expect(lurpakGroup?.offerCount).toBe(3);
    expect(lurpakGroup?.chainCount).toBe(3);
    // Cheapest Unit Price is Netto (54 kr/kg for 250g @ 13.50 kr) even though REMA totalPrice (12 kr) is lower!
    expect(lurpakGroup?.bestOffer).toMatchObject({
      chainId: "netto",
      totalPrice: 13.5,
      unitPriceMin: 54,
      packSizeDisplay: "250 g",
    });
    expect(
      lurpakGroup?.alternativeOffers.map((o) => ({
        chainId: o.chainId,
        unitPriceMin: o.unitPriceMin,
      })),
    ).toEqual([
      { chainId: "rema-1000", unitPriceMin: 60 },
      { chainId: "lidl", unitPriceMin: 75 },
    ]);

    // 2. Chain filtering dynamically recalculates bestOffer within active chains
    const remaLidlRes = await app.request(
      "/api/offers?window=current&includeNonFood=false&chainIds=rema-1000,lidl",
    );
    const remaLidlBody = (await remaLidlRes.json()) as typeof unifiedBody;
    const remaLidlLurpak = remaLidlBody.groups.find(
      (g) => g.categoryId === "smoer-og-blandingsprodukter",
    );
    expect(remaLidlLurpak?.bestOffer.chainId).toBe("rema-1000");
    expect(remaLidlLurpak?.alternativeOffers.map((o) => o.chainId)).toEqual([
      "lidl",
    ]);

    // Empty chainIds returns 0 groups
    const emptyChainRes = await app.request("/api/offers?chainIds=");
    const emptyChainBody = (await emptyChainRes.json()) as typeof unifiedBody;
    expect(emptyChainBody.groups).toHaveLength(0);

    // 3. Category filter
    const eggsOnlyRes = await app.request(
      "/api/offers?window=current&categoryId=skrabeaeg-og-aeg",
    );
    const eggsOnlyBody = (await eggsOnlyRes.json()) as typeof unifiedBody;
    expect(eggsOnlyBody.groups).toHaveLength(1);
    expect(eggsOnlyBody.groups[0]?.brand).toBe("Henriettelund");

    // 4. Free-text search across Product, Brand, Category, and raw description
    const searchByBrand = (await (
      await app.request("/api/offers?window=current&q=henriettelund")
    ).json()) as typeof unifiedBody;
    expect(searchByBrand.groups).toHaveLength(1);
    expect(searchByBrand.groups[0]?.categoryId).toBe("skrabeaeg-og-aeg");

    const searchByDesc = (await (
      await app.request("/api/offers?window=current&q=kernebrød")
    ).json()) as typeof unifiedBody;
    expect(searchByDesc.groups).toHaveLength(1);
    expect(searchByDesc.groups[0]?.brand).toBe("Kohberg");

    const searchByCategory = (await (
      await app.request("/api/offers?window=current&q=smør")
    ).json()) as typeof unifiedBody;
    expect(searchByCategory.groups.map((g) => g.categoryId)).toEqual([
      "smoer-og-blandingsprodukter",
    ]);

    // 5. Upcoming window includes BOTH next week's Circular AND future-starting mid-week Offer
    const upcomingRes = await app.request(
      "/api/offers?window=upcoming&includeNonFood=false",
    );
    const upcomingBody = (await upcomingRes.json()) as typeof unifiedBody;
    expect(upcomingBody.groups.map((g) => g.categoryId).sort()).toEqual([
      "maelk-og-mejeri",
      "smoer-og-blandingsprodukter",
    ]);

    // 6. Non-food toggle includes Kronelys when includeNonFood=true
    const withNonFoodRes = await app.request(
      "/api/offers?window=current&includeNonFood=true&sort=unit_price",
    );
    const withNonFoodBody = (await withNonFoodRes.json()) as typeof unifiedBody;
    expect(withNonFoodBody.groups).toHaveLength(5);
    // Sorted by lowest Unit Price ascending, null unit price (Kronelys) last:
    // Skrabeæg (1.80 kr/stk), Bananer (14 kr/kg), Kohberg (20 kr/kg), Lurpak (54 kr/kg), Kronelys (null)
    expect(
      withNonFoodBody.groups.map((g) => g.bestOffer.unitPriceMin),
    ).toEqual([1.8, 14, 20, 54, null]);

    // 7. Sort by lowest total price ascending:
    // Kohberg (10), Lurpak (bestOffer 13.50), Bananer (14), Skrabeæg (18), Kronelys (25)
    const byTotalPriceRes = await app.request(
      "/api/offers?window=current&includeNonFood=true&sort=total_price",
    );
    const byTotalPriceBody = (await byTotalPriceRes.json()) as typeof unifiedBody;
    expect(
      byTotalPriceBody.groups.map((g) => g.bestOffer.totalPrice),
    ).toEqual([10, 13.5, 14, 18, 25]);

    db.close();
  });

  it("supports plugging a custom OfferClassifier ahead of deterministic matching without altering ingestion", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");
    const fallback = new DeterministicOfferClassifier();

    const customClassifier: OfferClassifier = {
      classify(input) {
        if (input.title.toLowerCase().includes("special smør")) {
          return {
            productId: "prod:alias-special-smoer",
            productName: "Lurpak Smør",
            normalizedKey: "alias-special-smoer",
            brand: "Lurpak",
            categoryId: "smoer-og-blandingsprodukter",
            matchedExistingProduct: input.existingProducts.some(
              (p) => p.id === "prod:alias-special-smoer",
            ),
          };
        }
        return fallback.classify(input);
      },
    };

    const app = createApp({
      db,
      classifier: customClassifier,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-w49",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: {},
            },
          ],
        },
        {
          "rema-w49": [
            {
              source: "fake",
              externalId: "custom-1",
              circularExternalId: "rema-w49",
              chainExternalId: "rema-1000",
              title: "Special Smør Tilbud",
              description: "200 g",
              totalPrice: 11,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
        },
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });
    const res = await app.request("/api/offers");
    const body = (await res.json()) as {
      groups: Array<{
        productId: string;
        productName: string;
        categoryId: string;
      }>;
    };
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]).toMatchObject({
      productId: "prod:alias-special-smoer",
      productName: "Lurpak Smør",
      categoryId: "smoer-og-blandingsprodukter",
    });

    db.close();
  });

  it("does not double-multiply Unit Price when multipack 'N x size' matches multi-buy piecesMin", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-w49-multibuy",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              isNonFood: false,
              offerCount: 2,
              rawSnapshot: {},
            },
          ],
        },
        {
          "rema-w49-multibuy": [
            {
              source: "fake",
              externalId: "cola-2x15l",
              circularExternalId: "rema-w49-multibuy",
              chainExternalId: "rema-1000",
              title: "Coca-Cola Original",
              description: "2 x 1,5 liter. Frit valg.",
              totalPrice: 30,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 1,
              rawQuantity: {
                unitSymbol: "l",
                siUnitSymbol: "l",
                siFactor: 1,
                sizeFrom: 1.5,
                sizeTo: 1.5,
                piecesFrom: 1,
                piecesTo: 1,
                piecesMin: 2,
                piecesMax: 2,
              },
              rawSnapshot: {},
            },
            {
              source: "fake",
              externalId: "pepsi-2-for-6pack",
              circularExternalId: "rema-w49-multibuy",
              chainExternalId: "rema-1000",
              title: "Pepsi Max",
              description: "2 for 50 kr. 6 x 33 cl",
              totalPrice: 50,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 1,
              rawQuantity: {
                unitSymbol: "cl",
                siUnitSymbol: "l",
                siFactor: 0.01,
                sizeFrom: 33,
                sizeTo: 33,
                piecesFrom: 6,
                piecesTo: 6,
                piecesMin: 2,
                piecesMax: null,
              },
              rawSnapshot: {},
            },
          ],
        },
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });
    const res = await app.request("/api/offers");
    const body = (await res.json()) as OffersResponse;
    const allOffers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    const cola = allOffers.find((o) => o.externalId === "cola-2x15l");
    expect(cola).toMatchObject({
      unitPriceMin: 10,
      unitPriceMax: 10,
      standardUnit: "l",
      minBuyQuantity: 2,
    });

    const pepsi = allOffers.find((o) => o.externalId === "pepsi-2-for-6pack");
    expect(pepsi).toMatchObject({
      unitPriceMin: 12.63,
      unitPriceMax: 12.63,
      standardUnit: "l",
      minBuyQuantity: 2,
    });

    db.close();
  });

  it("prefers text-extracted multi-piece pack counts over under-reported 1 stk. rawQuantity and ignores purchase limits", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const baseOffer = {
      source: "fake",
      circularExternalId: "w49-stk-pack-sizes",
      chainExternalId: "rema-1000",
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T11:00:00.000Z",
      circularPage: 1,
    };

    const onePieceRawQuantity = {
      unitSymbol: "stk",
      siUnitSymbol: "stk",
      siFactor: 1,
      sizeFrom: 1,
      sizeTo: 1,
      piecesFrom: 1,
      piecesTo: 1,
      piecesMin: null,
      piecesMax: null,
    };

    const offersFixture: ExternalOffer[] = [
      {
        ...baseOffer,
        externalId: "rema-mikrotabs",
        title: "REMA 1000 Mikrotabs maskinopvask",
        description: "40 stk. 0.50 pr. stk.",
        totalPrice: 20,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "rema-rengoeringsservietter",
        title: "REMA 1000 Rengøringsservietter",
        description: "32 stk. 0.31 pr. stk.",
        totalPrice: 10,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "rema-batterier",
        title: "REMA 1000 Batterier",
        description: "3-10-pak Max. 6.67 pr. stk.",
        totalPrice: 20,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "netto-livol",
        title: "Livol",
        description: "150 stk. Pr. stk. 0,53",
        totalPrice: 79,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "netto-juletraeslys",
        title: "Juletræslys",
        description: "20-pak. 1,2 x 11 cm. Pr. stk. 1,00",
        totalPrice: 20,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "netto-bagepapir",
        title: "Le Chef bagepapir i ark",
        description: "30 ark. Pr. stk. 0,17",
        totalPrice: 5.21,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "netto-servietter",
        title: "Servietter",
        description: "40-pak. 40 x 40 cm. 3-lags. Pr. stk. 0,43",
        totalPrice: 17,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
      {
        ...baseOffer,
        externalId: "purchase-limit-guard",
        title: "Lurpak Smørbar",
        description: "Max. 6 stk. pr. kunde pr. dag",
        totalPrice: 15,
        rawQuantity: onePieceRawQuantity,
        rawSnapshot: {},
      },
    ];

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "w49-stk-pack-sizes",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              isNonFood: false,
              offerCount: offersFixture.length,
              rawSnapshot: {},
            },
          ],
        },
        {
          "w49-stk-pack-sizes": offersFixture,
        },
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });
    const res = await app.request("/api/offers");
    const body = (await res.json()) as OffersResponse;
    const allOffers = body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);

    const byExtId = new Map(allOffers.map((o) => [o.externalId, o]));

    expect(byExtId.get("rema-mikrotabs")).toMatchObject({
      unitPriceMin: 0.5,
      standardUnit: "stk",
      packSizeDisplay: "40 stk.",
    });
    expect(byExtId.get("rema-rengoeringsservietter")).toMatchObject({
      unitPriceMin: 0.31,
      standardUnit: "stk",
      packSizeDisplay: "32 stk.",
    });
    expect(byExtId.get("rema-batterier")).toMatchObject({
      unitPriceMax: 6.67,
      standardUnit: "stk",
      packSizeDisplay: "3–10-pak",
    });
    expect(byExtId.get("netto-livol")).toMatchObject({
      unitPriceMin: 0.53,
      standardUnit: "stk",
      packSizeDisplay: "150 stk.",
    });
    expect(byExtId.get("netto-juletraeslys")).toMatchObject({
      unitPriceMin: 1,
      standardUnit: "stk",
      packSizeDisplay: "20-pak",
    });
    expect(byExtId.get("netto-bagepapir")).toMatchObject({
      unitPriceMin: 0.17,
      standardUnit: "stk",
      packSizeDisplay: "30 ark",
    });
    expect(byExtId.get("netto-servietter")).toMatchObject({
      unitPriceMin: 0.43,
      standardUnit: "stk",
      packSizeDisplay: "40-pak",
    });
    expect(byExtId.get("purchase-limit-guard")).toMatchObject({
      unitPriceMin: 15,
      standardUnit: "stk",
      packSizeDisplay: "1 stk.",
    });

    db.close();
  });

  it("recalculates narrowed Product groups (bestOffer, alternatives, counts, Price Verdict, Next-Week Warning) across GET /api/offers filters", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const makeCircular = (
      chainExternalId: string,
      externalId: string,
      label: string,
      validFrom: string,
      validTo: string,
      offerCount: number,
    ): ExternalCircular => ({
      source: "fake",
      externalId,
      chainExternalId,
      label,
      validFrom,
      validTo,
      publishedAt: validFrom,
      isNonFood: false,
      offerCount,
      rawSnapshot: {},
    });

    const makeExternalOffer = (
      chainExternalId: string,
      circularExternalId: string,
      externalId: string,
      title: string,
      description: string,
      totalPrice: number,
      validFrom: string,
      validTo: string,
      grams: number,
    ): ExternalOffer => ({
      source: "fake",
      externalId,
      circularExternalId,
      chainExternalId,
      title,
      description,
      totalPrice,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom,
      validTo,
      publishedAt: validFrom,
      circularPage: 1,
      rawQuantity: {
        unitSymbol: "g",
        siUnitSymbol: "kg",
        siFactor: 0.001,
        sizeFrom: grams,
        sizeTo: grams,
        piecesFrom: 1,
        piecesTo: 1,
        piecesMin: null,
        piecesMax: null,
      },
      rawSnapshot: {},
    });

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            makeCircular("rema-1000", "rema-w45", "Uge 45", "2026-11-02T00:00:00.000Z", "2026-11-08T23:59:59.000Z", 1),
            makeCircular("rema-1000", "rema-w46", "Uge 46", "2026-11-09T00:00:00.000Z", "2026-11-15T23:59:59.000Z", 1),
            makeCircular("rema-1000", "rema-w47", "Uge 47", "2026-11-16T00:00:00.000Z", "2026-11-22T23:59:59.000Z", 1),
            makeCircular("rema-1000", "rema-w49", "Uge 49", "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", 2),
          ],
          netto: [
            makeCircular("netto", "netto-w49", "Uge 49", "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", 1),
            makeCircular("netto", "netto-w50", "Uge 50", "2026-12-06T00:00:00.000Z", "2026-12-12T23:59:59.000Z", 1),
          ],
        },
        {
          "rema-w45": [
            makeExternalOffer("rema-1000", "rema-w45", "hist-1", "Lurpak Smør", "200 g", 12, "2026-11-02T00:00:00.000Z", "2026-11-08T23:59:59.000Z", 200),
          ],
          "rema-w46": [
            makeExternalOffer("rema-1000", "rema-w46", "hist-2", "Lurpak Smør", "200 g", 14, "2026-11-09T00:00:00.000Z", "2026-11-15T23:59:59.000Z", 200),
          ],
          "rema-w47": [
            makeExternalOffer("rema-1000", "rema-w47", "hist-3", "Lurpak Smør", "200 g", 16, "2026-11-16T00:00:00.000Z", "2026-11-22T23:59:59.000Z", 200),
          ],
          "rema-w49": [
            makeExternalOffer("rema-1000", "rema-w49", "rema-lurpak-cur", "Lurpak Smør", "200 g", 15, "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", 200),
            makeExternalOffer("rema-1000", "rema-w49", "rema-oats-cur", "OTA Solgryn Havregryn", "1000 g", 12, "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", 1000),
          ],
          "netto-w49": [
            makeExternalOffer("netto", "netto-w49", "netto-lurpak-cur", "Lurpak Smør", "250 g", 12.5, "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", 250),
          ],
          "netto-w50": [
            makeExternalOffer("netto", "netto-w50", "netto-lurpak-next", "Lurpak Smør", "250 g", 13.75, "2026-12-06T00:00:00.000Z", "2026-12-12T23:59:59.000Z", 250),
          ],
        },
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });

    // Unfiltered current offers: Netto Lurpak is 50 kr/kg (great, no warning since next week is 55 kr/kg),
    // REMA 1000 Lurpak is 75 kr/kg (high, has exact-product warning for Netto next week at 55 kr/kg).
    const baseBody = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;

    const lurpakGroup = baseBody.groups.find((g) => g.productName === "Lurpak Smør");
    expect(lurpakGroup).toBeDefined();
    expect(lurpakGroup?.bestOffer.chainId).toBe("netto");
    expect(lurpakGroup?.alternativeOffers).toHaveLength(1);
    expect(lurpakGroup?.offerCount).toBe(2);
    expect(lurpakGroup?.chainCount).toBe(2);
    expect(lurpakGroup?.priceVerdict?.status).toBe("great");
    expect(lurpakGroup?.nextWeekWarning).toBeNull();

    // Narrow by q="rema": server must promote REMA Lurpak to bestOffer
    // and surface its high verdict + Next-Week Warning!
    const serverFilteredByQ = (await (
      await app.request("/api/offers?window=current&includeNonFood=false&q=rema")
    ).json()) as OffersResponse;

    expect(serverFilteredByQ.meta.totalOffers).toBe(2);
    const narrowedLurpak = serverFilteredByQ.groups.find(
      (g) => g.productName === "Lurpak Smør",
    );
    expect(narrowedLurpak?.bestOffer.chainId).toBe("rema-1000");
    expect(narrowedLurpak?.alternativeOffers).toEqual([]);
    expect(narrowedLurpak?.offerCount).toBe(1);
    expect(narrowedLurpak?.chainCount).toBe(1);
    expect(narrowedLurpak?.priceVerdict?.status).toBe("high");
    expect(narrowedLurpak?.nextWeekWarning?.upcomingChainId).toBe("netto");

    // Narrow by goodOffersOnly + sort by price_verdict
    const serverGood = (await (
      await app.request(
        "/api/offers?window=current&includeNonFood=false&goodOffersOnly=true&sort=price_verdict",
      )
    ).json()) as OffersResponse;
    const goodLurpak = serverGood.groups.find(
      (g) => g.productName === "Lurpak Smør",
    );
    expect(goodLurpak?.offerCount).toBe(1);
    expect(goodLurpak?.bestOffer.chainId).toBe("netto");
    expect(goodLurpak?.priceVerdict?.status).toBe("great");
    expect(serverGood.meta.totalOffers).toBe(
      serverGood.groups.reduce((sum, g) => sum + g.offerCount, 0),
    );

    // Filter by categoryId across sort modes
    for (const sort of ["category", "unit_price", "total_price", "price_verdict"] as const) {
      const serverSorted = (await (
        await app.request(
          `/api/offers?window=current&includeNonFood=false&categoryId=smoer-og-blandingsprodukter&sort=${sort}`,
        )
      ).json()) as OffersResponse;
      expect(serverSorted.groups).toHaveLength(1);
      expect(serverSorted.groups[0]?.productName).toBe("Lurpak Smør");
      expect(serverSorted.groups[0]?.offerCount).toBe(2);
      expect(serverSorted.meta.totalOffers).toBe(2);
    }

    db.close();
  });

  it("filters GET /api/offers by resolved categoryId when offers.category_id is NULL and falls back to products.category_id or default category", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-w49-cat-fallback",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              isNonFood: false,
              offerCount: 2,
              rawSnapshot: {},
            },
          ],
        },
        {
          "rema-w49-cat-fallback": [
            {
              source: "fake",
              externalId: "rema-lurpak-null-cat",
              circularExternalId: "rema-w49-cat-fallback",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 12,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
            {
              source: "fake",
              externalId: "rema-unlinked-null-cat",
              circularExternalId: "rema-w49-cat-fallback",
              chainExternalId: "rema-1000",
              title: "Ukendt specialvare",
              description: "1 stk",
              totalPrice: 20,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 2,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
        },
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });

    // Simulate offers.category_id being NULL while product keeps its category_id,
    // plus an unlinked offer without a Product and with NULL category_id.
    db.sqlite
      .prepare("UPDATE offers SET category_id = NULL WHERE external_id = ?")
      .run("rema-lurpak-null-cat");
    db.sqlite
      .prepare("UPDATE offers SET category_id = NULL WHERE external_id = ?")
      .run("rema-unlinked-null-cat");
    db.sqlite
      .prepare(
        "DELETE FROM offer_products WHERE offer_id IN (SELECT id FROM offers WHERE external_id = ?)",
      )
      .run("rema-unlinked-null-cat");

    const butterRes = await app.request(
      "/api/offers?window=current&categoryId=smoer-og-blandingsprodukter",
    );
    expect(butterRes.status).toBe(200);
    const butterBody = (await butterRes.json()) as OffersResponse;
    expect(butterBody.groups).toHaveLength(1);
    expect(butterBody.groups[0]).toMatchObject({
      productName: "Lurpak Smør",
      categoryId: "smoer-og-blandingsprodukter",
      categoryName: "Smør & blandingsprodukter",
      offerCount: 1,
    });
    expect(butterBody.meta.totalGroups).toBe(1);
    expect(butterBody.meta.totalOffers).toBe(1);

    const kolonialRes = await app.request(
      "/api/offers?window=current&categoryId=kolonial-og-konserves",
    );
    expect(kolonialRes.status).toBe(200);
    const kolonialBody = (await kolonialRes.json()) as OffersResponse;
    expect(kolonialBody.groups).toHaveLength(1);
    expect(kolonialBody.groups[0]).toMatchObject({
      productName: "Ukendt specialvare",
      categoryId: "kolonial-og-konserves",
      offerCount: 1,
    });
    expect(kolonialBody.meta.totalGroups).toBe(1);
    expect(kolonialBody.meta.totalOffers).toBe(1);

    db.close();
  });

  it("deduplicates same-Chain overlapping Offers deterministically (recording mergedOfferIds) while preserving distinct variants and non-overlapping windows", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-12-04T10:00:00.000Z");
    const syncTime = now.toISOString();

    const circularsFixture: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-uge",
          chainExternalId: "rema-1000",
          label: "Ugeavis 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: false,
          offerCount: 4,
          rawSnapshot: {},
        },
        {
          source: "fake",
          externalId: "rema-weekend",
          chainExternalId: "rema-1000",
          label: "Weekendavis",
          validFrom: "2026-12-03T00:00:00.000Z",
          validTo: "2026-12-06T22:59:59.000Z",
          publishedAt: "2026-12-02T11:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: {},
        },
        {
          source: "fake",
          externalId: "rema-next-week",
          chainExternalId: "rema-1000",
          label: "Ugeavis 50",
          validFrom: "2026-12-06T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-12-04T11:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: {},
        },
      ],
      netto: [
        {
          source: "fake",
          externalId: "netto-uge",
          chainExternalId: "netto",
          label: "Netto Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: {},
        },
      ],
    };

    const offersFixture: Record<string, ExternalOffer[]> = {
      "rema-uge": [
        // Duplicate 1 (no image, short desc, shorter validTo than weekend)
        {
          source: "fake",
          externalId: "lurpak-dup-a",
          circularExternalId: "rema-uge",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør",
          description: "  Godt smør  ",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 1,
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
          rawSnapshot: {},
        },
        // Duplicate 2 (has imageUrl -> wins tie-breaker #1 even though shorter description & validTo)
        {
          source: "fake",
          externalId: "lurpak-dup-b",
          circularExternalId: "rema-uge",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør",
          description: "Kort",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: "https://example.com/lurpak-rema.jpg",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 2,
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
          rawSnapshot: {},
        },
        // Real variant in same chain (250g @ 15 kr -> same 60 kr/kg, different packSizeDisplay & totalPrice)
        {
          source: "fake",
          externalId: "lurpak-variant-250",
          circularExternalId: "rema-uge",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 250 g",
          description: "Stor pakke",
          totalPrice: 15,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 3,
          rawQuantity: {
            unitSymbol: "g",
            siUnitSymbol: "kg",
            siFactor: 0.001,
            sizeFrom: 250,
            sizeTo: 250,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: {},
        },
        // Tie-breaker #2/#3 test on a second product (Arla Letmælk): same imageUrl (null), same desc length
        {
          source: "fake",
          externalId: "arla-uge-shorter",
          circularExternalId: "rema-uge",
          chainExternalId: "rema-1000",
          title: "Arla Letmælk",
          description: "   1 liter   ",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 4,
          rawQuantity: {
            unitSymbol: "l",
            siUnitSymbol: "l",
            siFactor: 1,
            sizeFrom: 1,
            sizeTo: 1,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: {},
        },
      ],
      "rema-weekend": [
        // Duplicate 3 for Lurpak from overlapping circular (no image -> loses to lurpak-dup-b)
        {
          source: "fake",
          externalId: "lurpak-dup-c",
          circularExternalId: "rema-weekend",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør",
          description: "Meget lang weekend beskrivelse",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-03T00:00:00.000Z",
          validTo: "2026-12-06T22:59:59.000Z",
          publishedAt: "2026-12-02T11:00:00.000Z",
          circularPage: 1,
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
          rawSnapshot: {},
        },
        // Overlapping Arla duplicate with later validTo -> wins tie-breaker #3 and keeps its own dates
        {
          source: "fake",
          externalId: "arla-weekend-later",
          circularExternalId: "rema-weekend",
          chainExternalId: "rema-1000",
          title: "Arla Letmælk",
          description: "1 liter",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-03T00:00:00.000Z",
          validTo: "2026-12-06T22:59:59.000Z",
          publishedAt: "2026-12-02T11:00:00.000Z",
          circularPage: 2,
          rawQuantity: {
            unitSymbol: "l",
            siUnitSymbol: "l",
            siFactor: 1,
            sizeFrom: 1,
            sizeTo: 1,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: {},
        },
      ],
      "rema-next-week": [
        // Non-overlapping week 50 Arla Letmælk at same price -> preserved in window=all!
        {
          source: "fake",
          externalId: "arla-next-week",
          circularExternalId: "rema-next-week",
          chainExternalId: "rema-1000",
          title: "Arla Letmælk",
          description: "1 liter",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-06T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-12-04T11:00:00.000Z",
          circularPage: 1,
          rawQuantity: {
            unitSymbol: "l",
            siUnitSymbol: "l",
            siFactor: 1,
            sizeFrom: 1,
            sizeTo: 1,
            piecesFrom: 1,
            piecesTo: 1,
            piecesMin: null,
            piecesMax: null,
          },
          rawSnapshot: {},
        },
      ],
      "netto-uge": [
        // Different chain at same price -> must NOT be deduplicated against REMA 1000
        {
          source: "fake",
          externalId: "lurpak-netto",
          circularExternalId: "netto-uge",
          chainExternalId: "netto",
          title: "Lurpak Smør",
          description: "Netto tilbud",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T11:00:00.000Z",
          circularPage: 1,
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
          rawSnapshot: {},
        },
      ],
    };

    // Seed duplicate rows directly into DB so read-time deduplicateSameChainOffers fallback is exercised end-to-end
    const classifier = new DeterministicOfferClassifier();
    const allCategories = await db.db.select().from(schema.categories).all();
    const seededProducts: Array<{
      id: string;
      name: string;
      normalizedKey: string;
      brand: string | null;
      categoryId: string;
    }> = [];

    for (const circular of Object.values(circularsFixture).flat()) {
      const circularId = `${circular.source}:${circular.externalId}`;
      await db.db.insert(schema.circulars).values({
        id: circularId,
        chainId: circular.chainExternalId,
        source: circular.source,
        externalId: circular.externalId,
        label: circular.label,
        validFrom: circular.validFrom,
        validTo: circular.validTo,
        publishedAt: circular.publishedAt,
        isNonFood: circular.isNonFood,
        offerCount: circular.offerCount,
        rawSnapshot: "{}",
        firstSyncedAt: syncTime,
        lastSyncedAt: syncTime,
      });

      for (const offer of offersFixture[circular.externalId] ?? []) {
        const cls = classifier.classify({
          title: offer.title,
          description: offer.description,
          isNonFood: false,
          chainId: offer.chainExternalId,
          existingProducts: seededProducts,
          categories: allCategories,
        });
        if (!seededProducts.some((p) => p.id === cls.productId)) {
          seededProducts.push({
            id: cls.productId,
            name: cls.productName,
            normalizedKey: cls.normalizedKey,
            brand: cls.brand,
            categoryId: cls.categoryId,
          });
          await db.db.insert(schema.products).values({
            id: cls.productId,
            name: cls.productName,
            normalizedKey: cls.normalizedKey,
            brand: cls.brand,
            categoryId: cls.categoryId,
            createdAt: syncTime,
            updatedAt: syncTime,
          });
        }
        const unit = normalizeUnitPrice({
          title: offer.title,
          description: offer.description,
          totalPrice: offer.totalPrice,
          rawQuantity: offer.rawQuantity,
        });
        await insertOffersWithProduct(db.db, {
          id: `${offer.chainExternalId}:${circularId}:${offer.externalId}`,
          chainId: offer.chainExternalId,
          circularId,
          source: offer.source,
          externalId: offer.externalId,
          title: offer.title,
          description: offer.description,
          totalPrice: offer.totalPrice,
          prePrice: offer.prePrice,
          currency: offer.currency,
          imageUrl: offer.imageUrl,
          validFrom: offer.validFrom,
          validTo: offer.validTo,
          publishedAt: offer.publishedAt,
          circularPage: offer.circularPage,
          isNonFood: false,
          productId: cls.productId,
          categoryId: cls.categoryId,
          brand: cls.brand,
          unitPriceMin: unit.unitPriceMin,
          unitPriceMax: unit.unitPriceMax,
          standardUnit: unit.standardUnit,
          minBuyQuantity: unit.minBuyQuantity,
          packSizeDisplay: unit.packSizeDisplay,
          rawQuantityJson: offer.rawQuantity ? JSON.stringify(offer.rawQuantity) : null,
          rawSnapshot: "{}",
          firstSyncedAt: syncTime,
          lastSyncedAt: syncTime,
        });
      }
    }

    const app = createApp({
      db,
      dataSource: createFakeDataSource({}, {}),
      clock: () => now,
    });

    const currentRes = await app.request("/api/offers?window=current");
    expect(currentRes.status).toBe(200);
    const currentBody = (await currentRes.json()) as OffersResponse;

    const lurpakGroup = currentBody.groups.find((g) => g.productName === "Lurpak Smør");
    expect(lurpakGroup).toBeDefined();
    // 3 surviving offers: REMA 200g representative (lurpak-dup-b), REMA 250g variant, Netto 200g
    expect(lurpakGroup?.offerCount).toBe(3);
    expect(lurpakGroup?.chainCount).toBe(2);

    const lurpakOffers = [
      lurpakGroup!.bestOffer,
      ...lurpakGroup!.alternativeOffers,
    ];
    const rema200 = lurpakOffers.find(
      (o) => o.chainId === "rema-1000" && o.packSizeDisplay === "200 g",
    );
    expect(rema200?.externalId).toBe("lurpak-dup-b");
    expect(rema200?.imageUrl).toBe("https://example.com/lurpak-rema.jpg");
    expect(rema200?.mergedOfferIds).toHaveLength(2);
    expect(
      lurpakOffers.some((o) => o.externalId === "lurpak-variant-250"),
    ).toBe(true);
    expect(lurpakOffers.some((o) => o.externalId === "lurpak-netto")).toBe(true);

    const arlaAllRes = await app.request("/api/offers?window=all");
    expect(arlaAllRes.status).toBe(200);
    const arlaAllBody = (await arlaAllRes.json()) as OffersResponse;
    const arlaGroup = arlaAllBody.groups.find((g) => g.productName === "Arla Letmælk");
    expect(arlaGroup).toBeDefined();
    // Week 49 (collapsed 2 -> 1, winner arla-weekend-later) + Week 50 (non-overlapping) = 2 offers
    expect(arlaGroup?.offerCount).toBe(2);
    expect(arlaGroup?.chainCount).toBe(1);
    const arlaOffers = [arlaGroup!.bestOffer, ...arlaGroup!.alternativeOffers];
    const arlaWeekend = arlaOffers.find(
      (o) => o.externalId === "arla-weekend-later",
    );
    expect(arlaWeekend).toBeDefined();
    expect(arlaWeekend?.validFrom).toBe("2026-12-03T00:00:00.000Z");
    expect(arlaWeekend?.validTo).toBe("2026-12-06T22:59:59.000Z");
    expect(arlaWeekend?.mergedOfferIds).toHaveLength(1);

    db.close();
  });
});
