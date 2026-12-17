import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import {
  parseBackfillArgs,
  runCliBackfill,
} from "../../src/server/cli/backfill.js";
import { runD1CliBackfill } from "../../src/server/cli/backfill-d1.js";
import { createDatabase } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import { linkSeededOffersToTheirProduct } from "../helpers/offer-product-links.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
import type {
  AliasRulesResponse,
  OffersResponse,
  ProductsResponse,
  ShoppingListResponse,
  WatchesResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

const NOW = new Date("2026-11-30T10:00:00.000Z");

const EMPTY_DATA_SOURCE: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

describe("BackfillService & Audit CLI seam (Ticket #58)", () => {
  const closables: Array<{ close(): void }> = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("audits legacy Unit Price and Category errors in dry-run without mutating DB, applies fixes in apply mode, and is idempotent on second run", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values([
      {
        id: "fake:rema-food",
        chainId: "rema-1000",
        source: "fake",
        externalId: "rema-food",
        label: "Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: false,
        offerCount: 2,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "fake:netto-nonfood",
        chainId: "netto",
        source: "fake",
        externalId: "netto-nonfood",
        label: "Non-food Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: true,
        offerCount: 1,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
    ]);

    await db.db.insert(schema.products).values([
      {
        id: "prod:heinz-chilisauce",
        name: "Heinz Chilisauce",
        normalizedKey: "heinz-chilisauce",
        brand: "Heinz",
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "prod:skiveost",
        name: "Skiveost 45+",
        normalizedKey: "skiveost",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "prod:koekkensaks",
        name: "Køkkensaks",
        normalizedKey: "koekkensaks",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      },
    ]);

    await db.db.insert(schema.offers).values([
      {
        id: "rema-1000:fake:rema-food:o1",
        chainId: "rema-1000",
        circularId: "fake:rema-food",
        source: "fake",
        externalId: "o1",
        title: "Heinz Chilisauce",
        description: "350 ml.\nPr. l 51,43\n-21 %",
        totalPrice: 18,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:heinz-chilisauce",
        categoryId: "kolonial-og-konserves",
        brand: "Heinz",
        unitPriceMin: 21,
        unitPriceMax: 51.43,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "350 ml",
        rawQuantityJson: JSON.stringify({
          unitSymbol: "ml",
          siUnitSymbol: "l",
          siFactor: 0.35,
          sizeMin: 350,
          sizeMax: 350,
        }),
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-food:o2",
        chainId: "rema-1000",
        circularId: "fake:rema-food",
        source: "fake",
        externalId: "o2",
        title: "Skiveost 45+",
        description: "500 g",
        totalPrice: 25,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 2,
        isNonFood: false,
        productId: "prod:skiveost",
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: 50,
        unitPriceMax: 50,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "500 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:01:00.000Z",
        lastSyncedAt: "2026-11-29T08:01:00.000Z",
      },
      {
        id: "netto:fake:netto-nonfood:o3",
        chainId: "netto",
        circularId: "fake:netto-nonfood",
        source: "fake",
        externalId: "o3",
        title: "Køkkensaks",
        description: "Rustfrit stål",
        totalPrice: 30,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:koekkensaks",
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: null,
        unitPriceMax: null,
        standardUnit: null,
        minBuyQuantity: 1,
        packSizeDisplay: null,
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:02:00.000Z",
        lastSyncedAt: "2026-11-29T08:02:00.000Z",
      },
    ]);

    const app = createApp({
      db,
      dataSource: EMPTY_DATA_SOURCE,
      clock: () => NOW,
    });
    linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });

    // 1. Dry run produces diff report without mutating DB
    const dryReport = await service.run({ dryRun: true });
    expect(dryReport.summary.dryRun).toBe(true);
    expect(dryReport.summary.hasChanges).toBe(true);
    expect(dryReport.summary.unitPriceChangesCount).toBe(1);
    expect(dryReport.summary.categoryChangesCount).toBe(2);
    expect(dryReport.unitPriceChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          offerId: "rema-1000:fake:rema-food:o1",
          before: expect.objectContaining({ unitPriceMin: 21, unitPriceMax: 51.43 }),
          after: expect.objectContaining({ unitPriceMin: 51.43, unitPriceMax: 51.43, standardUnit: "l" }),
        }),
      ]),
    );
    expect(dryReport.categoryChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          offerId: "rema-1000:fake:rema-food:o2",
          beforeCategoryId: "kolonial-og-konserves",
          afterCategoryId: "ost",
        }),
        expect.objectContaining({
          offerId: "netto:fake:netto-nonfood:o3",
          beforeCategoryId: "kolonial-og-konserves",
          afterCategoryId: "nonfood-og-diverse",
        }),
      ]),
    );

    const preApplyRes = await app.request("/api/offers?includeNonFood=true");
    const preApplyBody = (await preApplyRes.json()) as OffersResponse;
    const preApplyOffers = preApplyBody.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
    expect(preApplyOffers.find((o) => o.externalId === "o1")?.unitPriceMin).toBe(21);
    expect(preApplyOffers.find((o) => o.externalId === "o2")?.categoryId).toBe("kolonial-og-konserves");

    // 2. Apply mode persists fixes cleanly
    const applyReport = await service.run({ dryRun: false });
    expect(applyReport.summary.dryRun).toBe(false);
    expect(applyReport.summary.hasChanges).toBe(true);
    expect(applyReport.summary.offersUpdatedCount).toBe(3);

    const postApplyRes = await app.request("/api/offers?includeNonFood=true");
    const postApplyBody = (await postApplyRes.json()) as OffersResponse;
    const postApplyOffers = postApplyBody.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);

    const o1 = postApplyOffers.find((o) => o.externalId === "o1");
    expect(o1?.unitPriceMin).toBe(51.43);
    expect(o1?.unitPriceMax).toBe(51.43);
    expect(o1?.standardUnit).toBe("l");

    const o2 = postApplyOffers.find((o) => o.externalId === "o2");
    expect(o2?.categoryId).toBe("ost");

    const o3 = postApplyOffers.find((o) => o.externalId === "o3");
    expect(o3?.categoryId).toBe("nonfood-og-diverse");
    expect(o3?.isNonFood).toBe(true);

    // 3. Second apply run is completely idempotent (0 changes)
    const secondReport = await service.run({ dryRun: false });
    expect(secondReport.summary.hasChanges).toBe(false);
    expect(secondReport.summary.offersUpdatedCount).toBe(0);
    expect(secondReport.summary.unitPriceChangesCount).toBe(0);
    expect(secondReport.summary.categoryChangesCount).toBe(0);
    expect(secondReport.summary.productsCreatedCount).toBe(0);
    expect(secondReport.summary.productsUpdatedCount).toBe(0);
    expect(secondReport.summary.orphanedProductsDeletedCount).toBe(0);
  });

  it("reconciles merged and split Products, remaps Shopping List, Watches, Watch Matches, and Alias Rules, and deletes orphaned Products", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values([
      {
        id: "fake:lidl-w49",
        chainId: "lidl",
        source: "fake",
        externalId: "lidl-w49",
        label: "Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: false,
        offerCount: 3,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "fake:365-w49",
        chainId: "365discount",
        source: "fake",
        externalId: "365-w49",
        label: "Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: false,
        offerCount: 3,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:05:00.000Z",
        lastSyncedAt: "2026-11-29T08:05:00.000Z",
      },
    ]);

    await db.db.insert(schema.products).values([
      {
        id: "prod:stryhn-s-leverpostej",
        name: "Stryhn's Leverpostej",
        normalizedKey: "stryhn-s-leverpostej",
        brand: null,
        categoryId: "paalaeg-og-koel",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "prod:stryhns-leverpostej",
        name: "Stryhns Leverpostej",
        normalizedKey: "stryhns-leverpostej",
        brand: "Stryhns",
        categoryId: "paalaeg-og-koel",
        createdAt: "2026-11-29T08:05:00.000Z",
        updatedAt: "2026-11-29T08:05:00.000Z",
      },
      {
        id: "prod:jensens-sauce",
        name: "JENSENS Ande- eller flæskestegssauce",
        normalizedKey: "jensens-ande-flaeskestegssauce",
        brand: "Jensens",
        categoryId: "koed-og-fjerkrae",
        createdAt: "2026-11-29T08:01:00.000Z",
        updatedAt: "2026-11-29T08:01:00.000Z",
      },
      {
        id: "prod:jensens-kokken-sauce",
        name: "Jensens Køkken flæskestegs- eller andesauce",
        normalizedKey: "jensens-koekken-flaeskestegs-andesauce",
        brand: "Jensens Køkken",
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:06:00.000Z",
        updatedAt: "2026-11-29T08:06:00.000Z",
      },
      {
        id: "prod:tuborg-carlsberg-ol",
        name: "Tuborg/Carlsberg Øl",
        normalizedKey: "tuborg-carlsberg-oel",
        brand: "Tuborg",
        categoryId: "oel-vin-og-spiritus",
        createdAt: "2026-11-29T08:02:00.000Z",
        updatedAt: "2026-11-29T08:02:00.000Z",
      },
      {
        id: "prod:unused-orphan",
        name: "Gammelt Ubrugt Produkt",
        normalizedKey: "gammelt-ubrugt-produkt",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-20T08:00:00.000Z",
        updatedAt: "2026-11-20T08:00:00.000Z",
      },
      {
        id: "prod:watched-zero-offer",
        name: "Overvåget Sæsonprodukt",
        normalizedKey: "overvaaget-saesonprodukt",
        brand: null,
        categoryId: "frugt-og-groent",
        createdAt: "2026-11-20T08:00:00.000Z",
        updatedAt: "2026-11-20T08:00:00.000Z",
      },
    ]);

    await db.db.insert(schema.offers).values([
      {
        id: "lidl:fake:lidl-w49:stryhn1",
        chainId: "lidl",
        circularId: "fake:lidl-w49",
        source: "fake",
        externalId: "stryhn1",
        title: "Stryhn's Leverpostej",
        description: "450 g",
        totalPrice: 18,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:stryhn-s-leverpostej",
        categoryId: "paalaeg-og-koel",
        brand: null,
        unitPriceMin: 40,
        unitPriceMax: 40,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "450 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "365discount:fake:365-w49:stryhn2",
        chainId: "365discount",
        circularId: "fake:365-w49",
        source: "fake",
        externalId: "stryhn2",
        title: "Stryhns Leverpostej",
        description: "450 g",
        totalPrice: 16,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:stryhns-leverpostej",
        categoryId: "paalaeg-og-koel",
        brand: "Stryhns",
        unitPriceMin: 35.56,
        unitPriceMax: 35.56,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "450 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:05:00.000Z",
        lastSyncedAt: "2026-11-29T08:05:00.000Z",
      },
      {
        id: "lidl:fake:lidl-w49:jensens1",
        chainId: "lidl",
        circularId: "fake:lidl-w49",
        source: "fake",
        externalId: "jensens1",
        title: "JENSENS Ande- eller flæskestegssauce",
        description: "300 ml",
        totalPrice: 12,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 2,
        isNonFood: false,
        productId: "prod:jensens-sauce",
        categoryId: "koed-og-fjerkrae",
        brand: "Jensens",
        unitPriceMin: 40,
        unitPriceMax: 40,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "300 ml",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:01:00.000Z",
        lastSyncedAt: "2026-11-29T08:01:00.000Z",
      },
      {
        id: "365discount:fake:365-w49:jensens2",
        chainId: "365discount",
        circularId: "fake:365-w49",
        source: "fake",
        externalId: "jensens2",
        title: "Jensens Køkken flæskestegs- eller andesauce",
        description: "300 ml",
        totalPrice: 15,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 2,
        isNonFood: false,
        productId: "prod:jensens-kokken-sauce",
        categoryId: "kolonial-og-konserves",
        brand: "Jensens Køkken",
        unitPriceMin: 50,
        unitPriceMax: 50,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "300 ml",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:06:00.000Z",
        lastSyncedAt: "2026-11-29T08:06:00.000Z",
      },
      {
        id: "lidl:fake:lidl-w49:beer1",
        chainId: "lidl",
        circularId: "fake:lidl-w49",
        source: "fake",
        externalId: "beer1",
        title: "Tuborg/Carlsberg Øl",
        description: "6 x 33 cl",
        totalPrice: 30,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 3,
        isNonFood: false,
        productId: "prod:tuborg-carlsberg-ol",
        categoryId: "oel-vin-og-spiritus",
        brand: "Tuborg",
        unitPriceMin: 15.15,
        unitPriceMax: 15.15,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "6 x 33 cl",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:02:00.000Z",
        lastSyncedAt: "2026-11-29T08:02:00.000Z",
      },
      {
        id: "365discount:fake:365-w49:beer2",
        chainId: "365discount",
        circularId: "fake:365-w49",
        source: "fake",
        externalId: "beer2",
        title: "Carlsberg eller Tuborg Alkoholfri Øl",
        description: "6 x 33 cl",
        totalPrice: 24,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 3,
        isNonFood: false,
        productId: "prod:tuborg-carlsberg-ol",
        categoryId: "oel-vin-og-spiritus",
        brand: "Tuborg",
        unitPriceMin: 12.12,
        unitPriceMax: 12.12,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "6 x 33 cl",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:07:00.000Z",
        lastSyncedAt: "2026-11-29T08:07:00.000Z",
      },
    ]);

    // Link Shopping List entries, Watches, Watch Matches, and Alias Rules
    await db.db.insert(schema.shoppingListEntries).values([
      {
        kind: "offer",
        label: "Stryhn's Leverpostej",
        quantity: 1,
        checked: false,
        selectedOfferId: "lidl:fake:lidl-w49:stryhn1",
        productId: "prod:stryhn-s-leverpostej",
        categoryId: "paalaeg-og-koel",
        createdAt: "2026-11-29T09:00:00.000Z",
        updatedAt: "2026-11-29T09:00:00.000Z",
      },
      {
        kind: "offer",
        label: "Carlsberg eller Tuborg Alkoholfri Øl",
        quantity: 1,
        checked: false,
        selectedOfferId: "365discount:fake:365-w49:beer2",
        productId: "prod:tuborg-carlsberg-ol",
        categoryId: "oel-vin-og-spiritus",
        createdAt: "2026-11-29T09:01:00.000Z",
        updatedAt: "2026-11-29T09:01:00.000Z",
      },
      {
        kind: "free_text",
        label: "Sauce på tilbud",
        quantity: 1,
        checked: false,
        selectedOfferId: null,
        productId: "prod:jensens-sauce",
        categoryId: "koed-og-fjerkrae",
        createdAt: "2026-11-29T09:02:00.000Z",
        updatedAt: "2026-11-29T09:02:00.000Z",
      },
    ]);

    const insertedWatches = await db.db
      .insert(schema.watches)
      .values([
        {
          name: "Stryhn's watch",
          targetType: "product",
          targetProductId: "prod:stryhn-s-leverpostej",
          targetCategoryId: null,
          targetQuery: null,
          conditionType: "any",
          thresholdValue: null,
          thresholdUnit: null,
          chainIdsJson: null,
          isActive: true,
          createdAt: "2026-11-29T09:00:00.000Z",
          updatedAt: "2026-11-29T09:00:00.000Z",
        },
        {
          name: "Sæsonprodukt watch",
          targetType: "product",
          targetProductId: "prod:watched-zero-offer",
          targetCategoryId: null,
          targetQuery: null,
          conditionType: "any",
          thresholdValue: null,
          thresholdUnit: null,
          chainIdsJson: null,
          isActive: true,
          createdAt: "2026-11-29T09:00:00.000Z",
          updatedAt: "2026-11-29T09:00:00.000Z",
        },
      ])
      .returning({ id: schema.watches.id })
      .all();

    await db.db.insert(schema.watchMatches).values({
      watchId: insertedWatches[0]!.id,
      offerId: "lidl:fake:lidl-w49:stryhn1",
      isSeen: false,
      seenAt: null,
      matchedAt: "2026-11-29T09:05:00.000Z",
    });

    await db.db.insert(schema.aliasRules).values({
      ruleType: "product_merge",
      matchScope: "product_key",
      matchKey: "legacy-postej-alias",
      extraMatchKeysJson: "[]",
      sourceLabel: "Gammel Postej",
      sourceProductId: "prod:legacy-postej",
      targetProductId: "prod:stryhn-s-leverpostej",
      targetCategoryId: null,
      createdAt: "2026-11-29T09:00:00.000Z",
      updatedAt: "2026-11-29T09:00:00.000Z",
    });

    linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });
    const app = createApp({
      db,
      dataSource: EMPTY_DATA_SOURCE,
      clock: () => NOW,
    });

    const report = await service.run({ dryRun: false });
    expect(report.summary.hasChanges).toBe(true);
    expect(report.summary.productsMergedCount).toBe(2);
    expect(report.summary.productsSplitCount).toBe(1);
    expect(report.summary.orphanedProductsDeletedCount).toBe(3); // stryhn-s, one jensens, unused-orphan
    expect(report.productMerges).toHaveLength(2);
    expect(report.productSplits).toHaveLength(1);

    // SQLite foreign key check must be completely clean
    expect(db.sqlite.pragma("foreign_key_check")).toEqual([]);

    // Verify Products & Offers via HTTP API
    const offersRes = await app.request("/api/offers?includeNonFood=true");
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.groups).toHaveLength(4); // stryhns, jensens, regular beer, alcohol-free beer

    const stryhnGroup = offersBody.groups.find((g) => g.brand === "Stryhns");
    expect(stryhnGroup?.offerCount).toBe(2);
    expect(stryhnGroup?.productId).toBe("prod:stryhns-leverpostej");

    const jensensGroup = offersBody.groups.find((g) => g.brand === "Jensens Køkken");
    expect(jensensGroup?.offerCount).toBe(2);
    expect(jensensGroup?.categoryId).toBe("kolonial-og-konserves");

    const beerGroups = offersBody.groups.filter((g) => g.categoryId === "oel-vin-og-spiritus");
    expect(beerGroups).toHaveLength(2);
    const alcoholFreeOffer = beerGroups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.externalId === "beer2");
    expect(alcoholFreeOffer).toBeDefined();
    expect(alcoholFreeOffer?.products).not.toEqual(
      beerGroups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .find((o) => o.externalId === "beer1")?.products,
    );

    const productsRes = await app.request("/api/products");
    const productsBody = (await productsRes.json()) as ProductsResponse;
    const productIds = productsBody.products.map((p) => p.id);
    expect(productIds).not.toContain("prod:unused-orphan");
    expect(productIds).not.toContain("prod:stryhn-s-leverpostej");
    expect(productIds).toContain("prod:watched-zero-offer");

    // Verify Shopping List entries via HTTP API
    const shoppingRes = await app.request("/api/shopping-list");
    const shoppingBody = (await shoppingRes.json()) as ShoppingListResponse;
    const stryhnEntry = shoppingBody.entries.find((e) => e.label === "Stryhn's Leverpostej");
    expect(stryhnEntry?.productId).toBe("prod:stryhns-leverpostej");

    const alcoholFreeEntry = shoppingBody.entries.find(
      (e) => e.label === "Carlsberg eller Tuborg Alkoholfri Øl",
    );
    expect(alcoholFreeEntry?.productId).toBe(alcoholFreeOffer?.products[0]?.id);

    const jensensEntry = shoppingBody.entries.find((e) => e.label === "Sauce på tilbud");
    expect(jensensEntry?.productId).toBe(jensensGroup?.productId);
    expect(jensensEntry?.categoryId).toBe("kolonial-og-konserves");

    // Verify Watches & Watch Matches via HTTP API
    const watchesRes = await app.request("/api/watches");
    const watchesBody = (await watchesRes.json()) as WatchesResponse;
    const stryhnWatch = watchesBody.watches.find((w) => w.name === "Stryhn's watch");
    expect(stryhnWatch?.targetProductId).toBe("prod:stryhns-leverpostej");
    const seasonalWatch = watchesBody.watches.find((w) => w.name === "Sæsonprodukt watch");
    expect(seasonalWatch?.targetProductId).toBe("prod:watched-zero-offer");

    const watchMatchesRes = await app.request("/api/watch-matches");
    const watchMatchesBody = (await watchMatchesRes.json()) as WatchMatchesResponse;
    expect(watchMatchesBody.matches).toHaveLength(1);
    expect(watchMatchesBody.matches[0]?.offer.id).toBe("lidl:fake:lidl-w49:stryhn1");

    // Verify Alias Rules via HTTP API
    const aliasRes = await app.request("/api/alias-rules");
    const aliasBody = (await aliasRes.json()) as AliasRulesResponse;
    expect(aliasBody.rules).toHaveLength(1);
    expect(aliasBody.rules[0]?.targetProductId).toBe("prod:stryhns-leverpostej");

    // Idempotency check
    const secondReport = await service.run({ dryRun: false });
    expect(secondReport.summary.hasChanges).toBe(false);
    expect(secondReport.summary.offersUpdatedCount).toBe(0);
    expect(secondReport.summary.orphanedProductsDeletedCount).toBe(0);
  });

  it("honors persisted Alias Rules and reports remaining audit anomalies (wide ranges, missing unit prices, fallback Offers, near-duplicates)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values({
      id: "fake:rema-w49",
      chainId: "rema-1000",
      source: "fake",
      externalId: "rema-w49",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount: 7,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });

    await db.db.insert(schema.products).values([
      {
        id: "prod:oatly-ikaffe",
        name: "Oatly iKaffe",
        normalizedKey: "oatly-ikaffe",
        brand: "Oatly",
        categoryId: "maelk-og-mejeri",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "prod:havredrik-barista",
        name: "Økologisk Havredrik Barista",
        normalizedKey: "oekologisk-havredrik-barista",
        brand: null,
        categoryId: "maelk-og-mejeri",
        createdAt: "2026-11-29T08:01:00.000Z",
        updatedAt: "2026-11-29T08:01:00.000Z",
      },
      {
        id: "prod:speciel-snacks",
        name: "Specialitet i Glas",
        normalizedKey: "specialitet-i-glas",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:02:00.000Z",
        updatedAt: "2026-11-29T08:02:00.000Z",
      },
      {
        id: "prod:wide-ost",
        name: "Stor Blandingspose Ost",
        normalizedKey: "stor-blandingspose-ost",
        brand: null,
        categoryId: "ost",
        createdAt: "2026-11-29T08:03:00.000Z",
        updatedAt: "2026-11-29T08:03:00.000Z",
      },
      {
        id: "prod:mystery-product",
        name: "Zyxw Specialitet",
        normalizedKey: "zyxw-specialitet",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:04:00.000Z",
        updatedAt: "2026-11-29T08:04:00.000Z",
      },
      {
        id: "prod:roeget-laks-skiver",
        name: "Røget Laks Skiver",
        normalizedKey: "roeget-laks-skiver",
        brand: null,
        categoryId: "fisk-og-skaldyr",
        createdAt: "2026-11-29T08:05:00.000Z",
        updatedAt: "2026-11-29T08:05:00.000Z",
      },
      {
        id: "prod:koldroeget-laks-skiver",
        name: "Koldrøget Laks Skiver",
        normalizedKey: "koldroeget-laks-skiver",
        brand: null,
        categoryId: "fisk-og-skaldyr",
        createdAt: "2026-11-29T08:06:00.000Z",
        updatedAt: "2026-11-29T08:06:00.000Z",
      },
    ]);

    await db.db.insert(schema.offers).values([
      {
        id: "rema-1000:fake:rema-w49:a1",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a1",
        title: "Oatly iKaffe",
        description: "1 l",
        totalPrice: 15,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:oatly-ikaffe",
        categoryId: "maelk-og-mejeri",
        brand: "Oatly",
        unitPriceMin: 15,
        unitPriceMax: 15,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "1 l",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a2",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a2",
        title: "Økologisk Havredrik Barista",
        description: "1 l",
        totalPrice: 12,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:havredrik-barista",
        categoryId: "maelk-og-mejeri",
        brand: null,
        unitPriceMin: 12,
        unitPriceMax: 12,
        standardUnit: "l",
        minBuyQuantity: 1,
        packSizeDisplay: "1 l",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:01:00.000Z",
        lastSyncedAt: "2026-11-29T08:01:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a3",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a3",
        title: "Specialitet i Glas",
        description: "200 g",
        totalPrice: 20,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 2,
        isNonFood: false,
        productId: "prod:speciel-snacks",
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: 100,
        unitPriceMax: 100,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "200 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:02:00.000Z",
        lastSyncedAt: "2026-11-29T08:02:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a4",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a4",
        title: "Stor Blandingspose Ost",
        description: "100-350 g",
        totalPrice: 35,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 3,
        isNonFood: false,
        productId: "prod:wide-ost",
        categoryId: "ost",
        brand: null,
        unitPriceMin: 100,
        unitPriceMax: 350,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "100-350 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:03:00.000Z",
        lastSyncedAt: "2026-11-29T08:03:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a5",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a5",
        title: "Zyxw Specialitet",
        description: "God til aftensmaden",
        totalPrice: 29,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 4,
        isNonFood: false,
        productId: "prod:mystery-product",
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: null,
        unitPriceMax: null,
        standardUnit: null,
        minBuyQuantity: 1,
        packSizeDisplay: null,
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:04:00.000Z",
        lastSyncedAt: "2026-11-29T08:04:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a6",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a6",
        title: "Røget Laks Skiver",
        description: "150 g",
        totalPrice: 30,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 5,
        isNonFood: false,
        productId: "prod:roeget-laks-skiver",
        categoryId: "fisk-og-skaldyr",
        brand: null,
        unitPriceMin: 200,
        unitPriceMax: 200,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "150 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:05:00.000Z",
        lastSyncedAt: "2026-11-29T08:05:00.000Z",
      },
      {
        id: "rema-1000:fake:rema-w49:a7",
        chainId: "rema-1000",
        circularId: "fake:rema-w49",
        source: "fake",
        externalId: "a7",
        title: "Koldrøget Laks Skiver",
        description: "150 g",
        totalPrice: 33,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 5,
        isNonFood: false,
        productId: "prod:koldroeget-laks-skiver",
        categoryId: "fisk-og-skaldyr",
        brand: null,
        unitPriceMin: 220,
        unitPriceMax: 220,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "150 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:06:00.000Z",
        lastSyncedAt: "2026-11-29T08:06:00.000Z",
      },
    ]);

    linkSeededOffersToTheirProduct(db.sqlite!);
    const app = createApp({
      db,
      dataSource: EMPTY_DATA_SOURCE,
      clock: () => NOW,
    });

    // User creates a merge Alias Rule and a category reassignment Alias Rule via HTTP API
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceProductId: "prod:havredrik-barista",
        targetProductId: "prod:oatly-ikaffe",
      }),
    });
    expect(mergeRes.status).toBe(201);

    const catRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: "prod:speciel-snacks",
        targetCategoryId: "slik-og-snacks",
      }),
    });
    expect(catRes.status).toBe(201);

    const service = new BackfillService({ db, clock: () => NOW });
    const report = await service.run({ dryRun: false });

    // Alias Rules must remain honored (no reverting back to separate product or kolonial)
    const offersRes = await app.request("/api/offers?includeNonFood=true");
    const offersBody = (await offersRes.json()) as OffersResponse;
    const oatlyGroup = offersBody.groups.find((g) => g.productId === "prod:oatly-ikaffe");
    expect(oatlyGroup?.offerCount).toBe(2);

    const snacksOffer = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.externalId === "a3");
    expect(snacksOffer?.categoryId).toBe("slik-og-snacks");

    // Audit anomalies reported cleanly
    expect(report.anomalies.wideUnitPriceRangesCount).toBe(1);
    expect(report.anomalies.wideUnitPriceRanges[0]?.offerId).toBe("rema-1000:fake:rema-w49:a4");
    expect(report.anomalies.missingUnitPricesCount).toBe(1);
    expect(report.anomalies.missingUnitPrices[0]?.offerId).toBe("rema-1000:fake:rema-w49:a5");
    expect(report.anomalies.fallbackCategoryOffersCount).toBe(1);
    expect(report.anomalies.fallbackCategoryOffers[0]?.offerId).toBe("rema-1000:fake:rema-w49:a5");
    expect(report.anomalies.potentialNearDuplicateProductsCount).toBeGreaterThanOrEqual(1);
    expect(report.anomalies.potentialNearDuplicateProducts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          categoryId: "fisk-og-skaldyr",
        }),
      ]),
    );
  });

  it("supports local CLI backfill (--dry-run, --apply, --json, --db) and D1 CLI backfill over Cloudflare D1 HTTP API", async () => {
    expect(parseBackfillArgs([])).toEqual({ dryRun: true, json: false });
    expect(parseBackfillArgs(["--apply", "--json", "--db", "tmp.db"])).toEqual({
      dryRun: false,
      json: true,
      databasePath: "tmp.db",
    });
    expect(parseBackfillArgs(["--", "--dry-run", "--db=other.db"])).toEqual({
      dryRun: true,
      json: false,
      databasePath: "other.db",
    });
    expect(() => parseBackfillArgs(["--dry-run", "--apply"])).toThrow();
    expect(() => parseBackfillArgs(["--unknown"])).toThrow();

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-backfill-"));
    tempDirs.push(tempDir);
    const dbFile = path.join(tempDir, "local.db");

    const seedDb = createDatabase(dbFile);
    await seedDb.db.insert(schema.circulars).values({
      id: "fake:rema-w49",
      chainId: "rema-1000",
      source: "fake",
      externalId: "rema-w49",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount: 1,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });
    await seedDb.db.insert(schema.products).values({
      id: "prod:skiveost",
      name: "Skiveost 45+",
      normalizedKey: "skiveost",
      brand: null,
      categoryId: "kolonial-og-konserves",
      createdAt: "2026-11-29T08:00:00.000Z",
      updatedAt: "2026-11-29T08:00:00.000Z",
    });
    await seedDb.db.insert(schema.offers).values({
      id: "rema-1000:fake:rema-w49:c1",
      chainId: "rema-1000",
      circularId: "fake:rema-w49",
      source: "fake",
      externalId: "c1",
      title: "Skiveost 45+",
      description: "500 g",
      totalPrice: 25,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      circularPage: 1,
      isNonFood: false,
      productId: "prod:skiveost",
      categoryId: "kolonial-og-konserves",
      brand: null,
      unitPriceMin: 10,
      unitPriceMax: 50,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "500 g",
      rawQuantityJson: null,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });
    linkSeededOffersToTheirProduct(seedDb.sqlite!);
    seedDb.close();

    // Missing DB path throws without creating a file
    const missingDbPath = path.join(tempDir, "missing.db");
    await expect(
      runCliBackfill({ databasePath: missingDbPath, dryRun: true, silent: true }),
    ).rejects.toThrow();
    expect(fs.existsSync(missingDbPath)).toBe(false);

    // Local CLI dry-run + apply
    const cliDry = await runCliBackfill({
      databasePath: dbFile,
      dryRun: true,
      clock: () => NOW,
      silent: true,
    });
    expect(cliDry.summary.dryRun).toBe(true);
    expect(cliDry.summary.categoryChangesCount).toBe(1);

    const cliApply = await runCliBackfill({
      databasePath: dbFile,
      dryRun: false,
      clock: () => NOW,
      silent: true,
    });
    expect(cliApply.summary.dryRun).toBe(false);
    expect(cliApply.summary.offersUpdatedCount).toBe(1);

    const cliSecond = await runCliBackfill({
      databasePath: dbFile,
      dryRun: false,
      clock: () => NOW,
      silent: true,
    });
    expect(cliSecond.summary.hasChanges).toBe(false);

    // D1 CLI backfill via mocked Cloudflare D1 HTTP API backed by an in-memory SQLite DB
    const remoteSqlite = createDatabase(":memory:");
    closables.push(remoteSqlite);
    await remoteSqlite.db.insert(schema.circulars).values({
      id: "fake:netto-w49",
      chainId: "netto",
      source: "fake",
      externalId: "netto-w49",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount: 1,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });
    await remoteSqlite.db.insert(schema.products).values({
      id: "prod:roedloeg",
      name: "Danske Rødløg",
      normalizedKey: "danske-roedloeg",
      brand: null,
      categoryId: "kolonial-og-konserves",
      createdAt: "2026-11-29T08:00:00.000Z",
      updatedAt: "2026-11-29T08:00:00.000Z",
    });
    await remoteSqlite.db.insert(schema.offers).values({
      id: "netto:fake:netto-w49:r1",
      chainId: "netto",
      circularId: "fake:netto-w49",
      source: "fake",
      externalId: "r1",
      title: "Danske Rødløg",
      description: "500 g",
      totalPrice: 10,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      circularPage: 1,
      isNonFood: false,
      productId: "prod:roedloeg",
      categoryId: "kolonial-og-konserves",
      brand: null,
      unitPriceMin: 20,
      unitPriceMax: 20,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "500 g",
      rawQuantityJson: null,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });
    linkSeededOffersToTheirProduct(remoteSqlite.sqlite!);

    const mockD1Fetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        sql?: string;
        params?: unknown[];
        batch?: Array<{ sql: string; params?: unknown[] }>;
      };
      const execQuery = (sqlText: string, params: unknown[] = []) => {
        const stmt = remoteSqlite.sqlite.prepare(sqlText);
        if (url.endsWith("/raw")) {
          const rows = stmt.reader ? (stmt.raw(true).all(...params) as unknown[][]) : [];
          return {
            success: true,
            results: { rows },
            meta: { changes: 0 },
          };
        }
        if (stmt.reader) {
          const results = stmt.all(...params) as Record<string, unknown>[];
          return { success: true, results, meta: { changes: 0 } };
        }
        const info = stmt.run(...params);
        return {
          success: true,
          results: [],
          meta: { changes: info.changes },
        };
      };

      const result = body.batch
        ? remoteSqlite.sqlite.transaction(() =>
            body.batch!.map((item) => execQuery(item.sql, item.params ?? [])),
          )()
        : [execQuery(body.sql ?? "", body.params ?? [])];

      return new Response(JSON.stringify({ success: true, result }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const d1Dry = await runD1CliBackfill({
      accountId: "acc",
      databaseId: "db",
      apiToken: "tok",
      fetchImpl: mockD1Fetch,
      dryRun: true,
      clock: () => NOW,
      silent: true,
    });
    expect(d1Dry.summary.dryRun).toBe(true);
    expect(d1Dry.summary.categoryChangesCount).toBe(1);

    const d1Apply = await runD1CliBackfill({
      accountId: "acc",
      databaseId: "db",
      apiToken: "tok",
      fetchImpl: mockD1Fetch,
      dryRun: false,
      clock: () => NOW,
      silent: true,
    });
    expect(d1Apply.summary.dryRun).toBe(false);
    expect(d1Apply.summary.offersUpdatedCount).toBe(1);

    const d1Second = await runD1CliBackfill({
      accountId: "acc",
      databaseId: "db",
      apiToken: "tok",
      fetchImpl: mockD1Fetch,
      dryRun: false,
      clock: () => NOW,
      silent: true,
    });
    expect(d1Second.summary.hasChanges).toBe(false);
  });

  it("does not report same-Brand Products as near-duplicates when they share only Brand tokens (#81)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values({
      id: "fake:lidl-w49",
      chainId: "lidl",
      source: "fake",
      externalId: "lidl-w49",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount: 6,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });

    const items = [
      { key: "livarno-home-baenk", name: "LIVARNO HOME Bænk", brand: "LIVARNO HOME", categoryId: "nonfood-og-diverse" },
      { key: "livarno-home-toiletsaede", name: "LIVARNO HOME Toiletsæde", brand: "LIVARNO HOME", categoryId: "nonfood-og-diverse" },
      { key: "tulip-bacon-skiver", name: "Tulip Bacon i skiver", brand: "Tulip", categoryId: "koed-og-fjerkrae" },
      { key: "tulip-bacon", name: "Tulip bacon", brand: "Tulip", categoryId: "koed-og-fjerkrae" },
      { key: "red-bull", name: "Red Bull", brand: "Red Bull", categoryId: "drikkevarer" },
      { key: "red-bull-energy", name: "Red Bull Energy", brand: "Red Bull", categoryId: "drikkevarer" },
    ];

    await db.db.insert(schema.products).values(
      items.map((item) => ({
        id: `prod:${item.key}`,
        name: item.name,
        normalizedKey: item.key,
        brand: item.brand,
        categoryId: item.categoryId,
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      })),
    );

    await db.db.insert(schema.offers).values(
      items.map((item, index) => ({
        id: `lidl:fake:lidl-w49:n${index}`,
        chainId: "lidl",
        circularId: "fake:lidl-w49",
        source: "fake",
        externalId: `n${index}`,
        title: item.name,
        description: "1 stk.",
        totalPrice: 50,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: `prod:${item.key}`,
        categoryId: item.categoryId,
        brand: item.brand,
        unitPriceMin: 50,
        unitPriceMax: 50,
        standardUnit: "stk",
        minBuyQuantity: 1,
        packSizeDisplay: "1 stk.",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      })),
    );

    linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });
    const report = await service.run({ dryRun: true });

    const reportedPairs = report.anomalies.potentialNearDuplicateProducts
      .map((pair) => [pair.productA.name, pair.productB.name].sort().join(" <> "))
      .sort();
    expect(reportedPairs).toEqual([
      "Red Bull <> Red Bull Energy",
      "Tulip Bacon i skiver <> Tulip bacon",
    ]);
    expect(report.anomalies.potentialNearDuplicateProductsCount).toBe(2);
  });

  it("does not report Products that differ only by a one-character token as near-duplicates (#85)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values({
      id: "fake:lidl-w49",
      chainId: "lidl",
      source: "fake",
      externalId: "lidl-w49",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount: 2,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });

    const items = [
      { key: "vitamin-c", name: "Vitamin C", brand: null, categoryId: "kolonial-og-konserves" },
      { key: "vitamin-d", name: "Vitamin D", brand: null, categoryId: "kolonial-og-konserves" },
    ];

    await db.db.insert(schema.products).values(
      items.map((item) => ({
        id: `prod:${item.key}`,
        name: item.name,
        normalizedKey: item.key,
        brand: item.brand,
        categoryId: item.categoryId,
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      })),
    );

    await db.db.insert(schema.offers).values(
      items.map((item, index) => ({
        id: `lidl:fake:lidl-w49:n${index}`,
        chainId: "lidl",
        circularId: "fake:lidl-w49",
        source: "fake",
        externalId: `n${index}`,
        title: item.name,
        description: "1 stk.",
        totalPrice: 50,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: `prod:${item.key}`,
        categoryId: item.categoryId,
        brand: item.brand,
        unitPriceMin: 50,
        unitPriceMax: 50,
        standardUnit: "stk",
        minBuyQuantity: 1,
        packSizeDisplay: "1 stk.",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      })),
    );

    linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });
    const report = await service.run({ dryRun: true });

    const reportedPairs = report.anomalies.potentialNearDuplicateProducts
      .map((pair) => [pair.productA.name, pair.productB.name].sort().join(" <> "))
      .sort();
    expect(reportedPairs).toEqual([]);
    expect(report.anomalies.potentialNearDuplicateProductsCount).toBe(0);
  });

  it("re-normalizes Unit Price in non-food mode when a food-Circular Offer is promoted to nonfood-og-diverse via its Non-food Circular duplicate (#75)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    await db.db.insert(schema.circulars).values([
      {
        id: "fake:rema-food",
        chainId: "rema-1000",
        source: "fake",
        externalId: "rema-food",
        label: "Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: false,
        offerCount: 1,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "fake:netto-nonfood",
        chainId: "netto",
        source: "fake",
        externalId: "netto-nonfood",
        label: "Non-food Uge 49",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: true,
        offerCount: 1,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
    ]);

    await db.db.insert(schema.products).values({
      id: "prod:opbevaringsboks-i-plast",
      name: "Opbevaringsboks i plast",
      normalizedKey: "opbevaringsboks-i-plast",
      brand: null,
      categoryId: "nonfood-og-diverse",
      createdAt: "2026-11-29T08:00:00.000Z",
      updatedAt: "2026-11-29T08:00:00.000Z",
    });

    await db.db.insert(schema.offers).values([
      {
        id: "rema-1000:fake:rema-food:o1",
        chainId: "rema-1000",
        circularId: "fake:rema-food",
        source: "fake",
        externalId: "o1",
        title: "Opbevaringsboks i plast",
        description: "2 stk. 500 g",
        totalPrice: 50,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        isNonFood: false,
        productId: "prod:opbevaringsboks-i-plast",
        categoryId: "kolonial-og-konserves",
        brand: null,
        unitPriceMin: 100,
        unitPriceMax: 100,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "500 g",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      },
      {
        id: "netto:fake:netto-nonfood:o2",
        chainId: "netto",
        circularId: "fake:netto-nonfood",
        source: "fake",
        externalId: "o2",
        title: "Opbevaringsboks i plast",
        description: "2 stk. 500 g",
        totalPrice: 50,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 2,
        isNonFood: true,
        productId: "prod:opbevaringsboks-i-plast",
        categoryId: "nonfood-og-diverse",
        brand: null,
        unitPriceMin: 25,
        unitPriceMax: 25,
        standardUnit: "stk",
        minBuyQuantity: 1,
        packSizeDisplay: "2 stk.",
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:01:00.000Z",
        lastSyncedAt: "2026-11-29T08:01:00.000Z",
      },
    ]);

    linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });
    const report = await service.run({ dryRun: false });
    expect(report.summary.offersUpdatedCount).toBe(1);
    expect(report.summary.unitPriceChangesCount).toBe(1);

    const app = createApp({
      db,
      dataSource: EMPTY_DATA_SOURCE,
      clock: () => NOW,
    });
    const offersRes = await app.request("/api/offers?window=current&includeNonFood=true");
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.groups).toHaveLength(1);
    const allOffers = [
      offersBody.groups[0]!.bestOffer,
      ...offersBody.groups[0]!.alternativeOffers,
    ];
    for (const offer of allOffers) {
      expect(offer.isNonFood).toBe(true);
      expect(offer.categoryId).toBe("nonfood-og-diverse");
      expect(offer.standardUnit).toBe("stk");
      expect(offer.unitPriceMin).toBe(25);
      expect(offer.packSizeDisplay).toBe("2 stk.");
    }

    const secondReport = await service.run({ dryRun: true });
    expect(secondReport.summary.hasChanges).toBe(false);
  });

  it.each([
    {
      bounds: "identical",
      weeklyValidFrom: "2026-11-28T23:00:00.000Z",
      nonFoodValidTo: "2026-12-05T22:59:59.000Z",
    },
    {
      bounds: "widened",
      weeklyValidFrom: "2026-11-25T23:00:00.000Z",
      nonFoodValidTo: "2026-12-12T22:59:59.000Z",
    },
  ])(
    "persists the Non-food Circular listing on the surviving Offer when apply merges a weekly and a Non-food Circular copy with $bounds bounds (#77)",
    async ({ weeklyValidFrom, nonFoodValidTo }) => {
      const db = createDatabase(":memory:");
      closables.push(db);

      const circularBase = {
        chainId: "netto",
        source: "fake",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        offerCount: 1,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      };
      await db.db.insert(schema.circulars).values([
        {
          ...circularBase,
          id: "fake:netto-weekly",
          externalId: "netto-weekly",
          label: "Uge 49",
          validFrom: weeklyValidFrom,
          isNonFood: false,
        },
        {
          ...circularBase,
          id: "fake:netto-nonfood",
          externalId: "netto-nonfood",
          label: "Non-food Uge 49",
          validTo: nonFoodValidTo,
          isNonFood: true,
        },
      ]);

      await db.db.insert(schema.products).values({
        id: "prod:luffer",
        name: "Luffer",
        normalizedKey: "luffer",
        brand: null,
        categoryId: "kolonial-og-konserves",
        createdAt: "2026-11-29T08:00:00.000Z",
        updatedAt: "2026-11-29T08:00:00.000Z",
      });

      const offerBase = {
        chainId: "netto",
        source: "fake",
        title: "Luffer",
        description: "Flere varianter",
        totalPrice: 40,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        productId: "prod:luffer",
        brand: null,
        unitPriceMin: 40,
        unitPriceMax: 40,
        standardUnit: "stk",
        minBuyQuantity: 1,
        packSizeDisplay: null,
        rawQuantityJson: null,
        rawSnapshot: "{}",
        firstSyncedAt: "2026-11-29T08:00:00.000Z",
        lastSyncedAt: "2026-11-29T08:00:00.000Z",
      };
      await db.db.insert(schema.offers).values([
        {
          ...offerBase,
          id: "netto:fake:netto-weekly:o1",
          circularId: "fake:netto-weekly",
          externalId: "o1",
          validFrom: weeklyValidFrom,
          validTo: "2026-12-05T22:59:59.000Z",
          circularPage: 12,
          isNonFood: false,
          categoryId: "kolonial-og-konserves",
        },
        {
          ...offerBase,
          id: "netto:fake:netto-nonfood:o2",
          circularId: "fake:netto-nonfood",
          externalId: "o2",
          validTo: nonFoodValidTo,
          circularPage: 3,
          isNonFood: true,
          categoryId: "nonfood-og-diverse",
        },
      ]);

      linkSeededOffersToTheirProduct(db.sqlite!);
    const service = new BackfillService({ db, clock: () => NOW });
      const applyReport = await service.run({ dryRun: false });
      expect(applyReport.summary.duplicateOffersMergedCount).toBe(1);

      const surviving = await db.db.select().from(schema.offers);
      expect(surviving).toHaveLength(1);
      expect(surviving[0]).toMatchObject({
        listedInNonFoodCircular: true,
        categoryId: "nonfood-og-diverse",
        validFrom: weeklyValidFrom,
        validTo: nonFoodValidTo,
      });

      const secondReport = await service.run({ dryRun: true });
      expect(secondReport.summary.offersUpdatedCount).toBe(0);
      expect(secondReport.summary.duplicateOffersMergedCount).toBe(0);
      expect(secondReport.summary.hasChanges).toBe(false);
    },
  );
});
