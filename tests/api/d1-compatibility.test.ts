import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import {
  createDatabase,
  createD1Database,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import {
  offerColumns,
  oneLinkPerOffer,
} from "../helpers/offer-product-links.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

function createTestDataSource(
  circularsByChain: Record<string, ExternalCircular[]>,
  offersByCircular: Record<string, ExternalOffer[]>,
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainIds?: string[]): Promise<ExternalCircular[]> {
      if (!chainIds || chainIds.length === 0) {
        return Object.values(circularsByChain).flat();
      }
      return chainIds.flatMap((chainId) => circularsByChain[chainId] ?? []);
    },
    async fetchOffers(circularExternalId: string): Promise<ExternalOffer[]> {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

function createEmptyDataSource(): CircularDataSource {
  return createTestDataSource({}, {});
}

describe("D1 compatibility at HTTP API + SQLite seam", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("handles Chains, Categories, and Settings over Drizzle D1 adapter without BEGIN/COMMIT or db.sqlite", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const fakeD1 = createStrictFakeD1(seedDb.sqlite);
    const d1AppDb = createD1Database(fakeD1);
    expect((d1AppDb as { sqlite?: unknown }).sqlite).toBeUndefined();

    const app = createApp({
      db: d1AppDb,
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const chainsRes = await app.request("/api/chains");
    expect(chainsRes.status).toBe(200);
    const chainsBody = (await chainsRes.json()) as {
      chains: Array<{ id: string; name: string }>;
    };
    expect(chainsBody.chains).toHaveLength(5);

    const categoriesRes = await app.request("/api/categories");
    expect(categoriesRes.status).toBe(200);
    const categoriesBody = (await categoriesRes.json()) as {
      categories: Array<{ id: string; name: string }>;
    };
    expect(categoriesBody.categories.length).toBeGreaterThanOrEqual(20);

    const settingsGetRes = await app.request("/api/settings");
    expect(settingsGetRes.status).toBe(200);
    const initialSettings = (await settingsGetRes.json()) as {
      defaultChainIds: string[];
      includeNonFood: boolean;
      tripPlanMaxChains: number;
    };
    expect(initialSettings.defaultChainIds).toHaveLength(5);

    const settingsPatchRes = await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        defaultChainIds: ["rema-1000", "netto"],
        includeNonFood: true,
        tripPlanMaxChains: 3,
      }),
    });
    expect(settingsPatchRes.status).toBe(200);
    const updatedSettings = (await settingsPatchRes.json()) as {
      defaultChainIds: string[];
      includeNonFood: boolean;
      tripPlanMaxChains: number;
    };
    expect(updatedSettings).toMatchObject({
      defaultChainIds: ["rema-1000", "netto"],
      includeNonFood: true,
      tripPlanMaxChains: 3,
    });
  });

  it("syncs Circulars and Offers and queries Offers, Products, and Price History over Drizzle D1 adapter", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const d1AppDb = createD1Database(createStrictFakeD1(seedDb.sqlite));
    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
      dataSource: createTestDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-w47",
              chainExternalId: "rema-1000",
              label: "Uge 47",
              validFrom: "2026-11-07T23:00:00.000Z",
              validTo: "2026-11-14T22:59:59.000Z",
              publishedAt: "2026-11-04T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w47" },
            },
            {
              source: "fake",
              externalId: "rema-w48",
              chainExternalId: "rema-1000",
              label: "Uge 48",
              validFrom: "2026-11-14T23:00:00.000Z",
              validTo: "2026-11-21T22:59:59.000Z",
              publishedAt: "2026-11-11T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w48" },
            },
            {
              source: "fake",
              externalId: "rema-w49",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-21T23:00:00.000Z",
              validTo: "2026-11-28T22:59:59.000Z",
              publishedAt: "2026-11-18T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w49" },
            },
            {
              source: "fake",
              externalId: "rema-w50",
              chainExternalId: "rema-1000",
              label: "Uge 50",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w50" },
            },
          ],
          netto: [
            {
              source: "fake",
              externalId: "netto-w51",
              chainExternalId: "netto",
              label: "Uge 51",
              validFrom: "2026-12-05T23:00:00.000Z",
              validTo: "2026-12-12T22:59:59.000Z",
              publishedAt: "2026-11-29T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "netto-w51" },
            },
          ],
        },
        {
          "rema-w47": [
            {
              source: "fake",
              externalId: "lurpak-47",
              circularExternalId: "rema-w47",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 18,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-07T23:00:00.000Z",
              validTo: "2026-11-14T22:59:59.000Z",
              publishedAt: "2026-11-04T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
          "rema-w48": [
            {
              source: "fake",
              externalId: "lurpak-48",
              circularExternalId: "rema-w48",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 16,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-14T23:00:00.000Z",
              validTo: "2026-11-21T22:59:59.000Z",
              publishedAt: "2026-11-11T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
          "rema-w49": [
            {
              source: "fake",
              externalId: "lurpak-49",
              circularExternalId: "rema-w49",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 14,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-21T23:00:00.000Z",
              validTo: "2026-11-28T22:59:59.000Z",
              publishedAt: "2026-11-18T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
          "rema-w50": [
            {
              source: "fake",
              externalId: "lurpak-50",
              circularExternalId: "rema-w50",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 15,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
          "netto-w51": [
            {
              source: "fake",
              externalId: "lurpak-51",
              circularExternalId: "netto-w51",
              chainExternalId: "netto",
              title: "Lurpak Smør",
              description: "200 g",
              totalPrice: 10,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-12-05T23:00:00.000Z",
              validTo: "2026-12-12T22:59:59.000Z",
              publishedAt: "2026-11-29T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
        },
      ),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      status: string;
      totalCircularsIngested: number;
      totalOffersIngested: number;
    };
    expect(syncBody).toMatchObject({
      status: "completed",
      totalCircularsIngested: 5,
      totalOffersIngested: 5,
    });

    const syncStatusRes = await app.request("/api/sync/status");
    expect(syncStatusRes.status).toBe(200);
    const syncStatus = (await syncStatusRes.json()) as { isStale: boolean };
    expect(syncStatus.isStale).toBe(false);

    const offersRes = await app.request("/api/offers?window=current");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as {
      groups: Array<{
        productId: string;
        bestOffer: {
          title: string;
          priceVerdict?: { status: string; dataPointCount: number } | null;
          nextWeekWarning?: { kind: string; upcomingChainId: string } | null;
        };
      }>;
    };
    expect(offersBody.groups).toHaveLength(1);
    const lurpakOffer = offersBody.groups[0]?.bestOffer;
    expect(lurpakOffer?.title).toBe("Lurpak Smør");
    expect(lurpakOffer?.priceVerdict?.status).toBe("good");
    expect(lurpakOffer?.priceVerdict?.dataPointCount).toBe(4);
    expect(lurpakOffer?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "netto",
    });

    const productsRes = await app.request("/api/products");
    expect(productsRes.status).toBe(200);
    const productsBody = (await productsRes.json()) as {
      products: Array<{ id: string; name: string; standardUnit: string | null }>;
    };
    expect(productsBody.products).toHaveLength(1);
    expect(productsBody.products[0]).toMatchObject({
      name: "Lurpak Smør",
      standardUnit: "kg",
    });

    const productId = productsBody.products[0]?.id;
    expect(productId).toBeTruthy();
    const historyRes = await app.request(
      `/api/products/${encodeURIComponent(productId!)}/history`,
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      points: unknown[];
      summary: { hasSufficientHistory: boolean };
    };
    expect(historyBody.points).toHaveLength(4);
    expect(historyBody.summary.hasSufficientHistory).toBe(true);
  });

  it("handles Shopping List, Watches, Watch Matches, Trip Plan, and Alias Rules over Drizzle D1 adapter", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const d1AppDb = createD1Database(createStrictFakeD1(seedDb.sqlite));
    const circularMap: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w50",
          chainExternalId: "rema-1000",
          label: "Uge 50",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "rema-w50" },
        },
      ],
      netto: [
        {
          source: "fake",
          externalId: "netto-w50",
          chainExternalId: "netto",
          label: "Uge 50",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "netto-w50" },
        },
      ],
    };
    const offerMap: Record<string, ExternalOffer[]> = {
      "rema-w50": [
        {
          source: "fake",
          externalId: "lurpak-a",
          circularExternalId: "rema-w50",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør",
          description: "200 g",
          totalPrice: 14,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: {},
        },
        {
          source: "fake",
          externalId: "kaffe-a",
          circularExternalId: "rema-w50",
          chainExternalId: "rema-1000",
          title: "Merrild Kaffe",
          description: "400 g",
          totalPrice: 35,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 2,
          rawQuantity: null,
          rawSnapshot: {},
        },
      ],
      "netto-w50": [
        {
          source: "fake",
          externalId: "lurpak-b",
          circularExternalId: "netto-w50",
          chainExternalId: "netto",
          title: "Lurpak Øko",
          description: "200 g",
          totalPrice: 16,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: {},
        },
      ],
    };

    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
      dataSource: createTestDataSource(circularMap, offerMap),
    });

    // 1. Initial sync -> seeds Offers and Products
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );

    const productsBody = (await (
      await app.request("/api/products")
    ).json()) as {
      products: Array<{ id: string; name: string }>;
    };
    const lurpakProduct = productsBody.products.find((p) =>
      p.name.includes("Lurpak Smør"),
    );
    const lurpakOkoProduct = productsBody.products.find((p) =>
      p.name.includes("Lurpak Øko"),
    );
    expect(lurpakProduct).toBeDefined();
    expect(lurpakOkoProduct).toBeDefined();

    // 2. Watches + Watch Matches
    const createWatchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "keyword",
        targetQuery: "kaffe",
        conditionType: "max_total_price",
        thresholdValue: 40,
      }),
    });
    expect(createWatchRes.status).toBe(201);
    const createdWatch = (await createWatchRes.json()) as { id: number };

    const updateWatchRes = await app.request(
      `/api/watches/${createdWatch.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Billig Kaffe" }),
      },
    );
    expect(updateWatchRes.status).toBe(200);

    // Re-sync triggers WatchEvaluator -> creates Watch Match
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as {
      matches: Array<{ id: number; isSeen: boolean }>;
      unreadCount: number;
    };
    expect(matchesBody.matches).toHaveLength(1);
    expect(matchesBody.unreadCount).toBe(1);

    const matchId = matchesBody.matches[0]!.id;
    const toListRes = await app.request(
      `/api/watch-matches/${matchId}/to-shopping-list`,
      { method: "POST" },
    );
    expect(toListRes.status).toBe(201);

    const markAllRes = await app.request("/api/watch-matches/mark-all-seen", {
      method: "POST",
    });
    expect(markAllRes.status).toBe(200);
    expect(await markAllRes.json()).toMatchObject({
      updatedCount: 1,
      unreadCount: 0,
    });

    const markUnreadRes = await app.request(
      `/api/watch-matches/${matchId}/seen`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seen: false }),
      },
    );
    expect(markUnreadRes.status).toBe(200);

    // 3. Shopping List + Trip Plan
    const freeTextRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "free_text", label: "Mælk", quantity: 2 }),
    });
    expect(freeTextRes.status).toBe(201);
    const freeTextEntry = (await freeTextRes.json()) as { id: number };

    const checkRes = await app.request(
      `/api/shopping-list/${freeTextEntry.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checked: true }),
      },
    );
    expect(checkRes.status).toBe(200);

    const clearCheckedRes = await app.request(
      "/api/shopping-list?scope=checked",
      { method: "DELETE" },
    );
    expect(clearCheckedRes.status).toBe(200);
    expect(await clearCheckedRes.json()).toMatchObject({
      deletedCount: 1,
      scope: "checked",
    });

    const deleteMissingEntryRes = await app.request(
      "/api/shopping-list/999999",
      { method: "DELETE" },
    );
    expect(deleteMissingEntryRes.status).toBe(404);

    const tripPlanRes = await app.request("/api/trip-plan/optimize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxChains: 2 }),
    });
    expect(tripPlanRes.status).toBe(200);
    const tripPlanBody = (await tripPlanRes.json()) as {
      recommendedPlan: { grandTotal: number } | null;
    };
    expect(tripPlanBody.recommendedPlan?.grandTotal).toBe(35);

    // 4. Alias Rules (merge-products + reassign + delete)
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: lurpakOkoProduct!.id,
        targetProductId: lurpakProduct!.id,
      }),
    });
    expect(mergeRes.status).toBe(201);
    const mergeBody = (await mergeRes.json()) as {
      rule: { id: number };
      affectedOfferCount: number;
    };
    expect(mergeBody.affectedOfferCount).toBe(1);

    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: "rema-1000:fake:rema-w50:kaffe-a",
        targetCategoryId: "maelk-og-mejeri",
      }),
    });
    expect(reassignRes.status).toBe(201);
    const reassignBody = (await reassignRes.json()) as {
      rule: { id: number };
      affectedOfferCount: number;
    };
    expect(reassignBody.affectedOfferCount).toBe(1);

    const rulesRes = await app.request("/api/alias-rules");
    expect(rulesRes.status).toBe(200);
    const rulesBody = (await rulesRes.json()) as {
      rules: Array<{ id: number }>;
    };
    expect(rulesBody.rules).toHaveLength(2);

    // Re-sync applies persisted Alias Rules without error
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );

    const deleteRuleRes = await app.request(
      `/api/alias-rules/${mergeBody.rule.id}`,
      { method: "DELETE" },
    );
    expect(deleteRuleRes.status).toBe(200);

    const deleteMissingRuleRes = await app.request("/api/alias-rules/999999", {
      method: "DELETE",
    });
    expect(deleteMissingRuleRes.status).toBe(404);

    // 5. Delete Watch + verify 404 on missing Watch
    expect(
      (await app.request(`/api/watches/${createdWatch.id}`, { method: "DELETE" }))
        .status,
    ).toBe(200);
    expect(
      (await app.request(`/api/watches/${createdWatch.id}`, { method: "DELETE" }))
        .status,
    ).toBe(404);
  });

  it("chunks IN(...) queries and batch statements when syncing and querying >110 Products and Offers under D1's 100-parameter limit", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const fakeD1 = createStrictFakeD1(seedDb.sqlite);
    const batchSizes: number[] = [];
    const trackedD1: D1DatabaseLike = {
      prepare: (q) => fakeD1.prepare(q),
      exec: fakeD1.exec ? (q) => fakeD1.exec!(q) : undefined,
      async batch<T = unknown>(statements: readonly D1PreparedStatementLike[]) {
        batchSizes.push(statements.length);
        return fakeD1.batch<T>(statements);
      },
    };
    const d1AppDb = createD1Database(trackedD1);

    const OFFER_COUNT = 120;
    const toAlphaCode = (n: number): string => {
      const a = String.fromCharCode(97 + Math.floor(n / (26 * 26)));
      const b = String.fromCharCode(97 + (Math.floor(n / 26) % 26));
      const c = String.fromCharCode(97 + (n % 26));
      return `${a}${b}${c}`;
    };
    const bulkOffers: ExternalOffer[] = Array.from(
      { length: OFFER_COUNT },
      (_, idx) => ({
        source: "fake",
        externalId: `bulk-offer-${idx + 1}`,
        circularExternalId: "rema-bulk",
        chainExternalId: "rema-1000",
        title: `Testvare ${toAlphaCode(idx)} Øko`,
        description: "500 g",
        totalPrice: 10 + (idx % 20),
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: {},
      }),
    );

    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
      dataSource: createTestDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-bulk",
              chainExternalId: "rema-1000",
              label: "Uge 49 Stor",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              isNonFood: false,
              offerCount: OFFER_COUNT,
              rawSnapshot: { id: "rema-bulk" },
            },
          ],
        },
        { "rema-bulk": bulkOffers },
      ),
    });

    // Create a Watch before sync so WatchEvaluator runs on all 120 ingested offer IDs
    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "keyword",
        targetQuery: "Testvare aaa",
        conditionType: "any",
      }),
    });
    expect(watchRes.status).toBe(201);

    // 1. Sync >110 offers (also verifies batch chunking <= 40 statements per D1 batch call)
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { totalOffersIngested: number };
    expect(syncBody.totalOffersIngested).toBe(OFFER_COUNT);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(40);

    // 2. GET /api/offers with >110 products (PriceHistoryService + hydration)
    const offersRes = await app.request("/api/offers?window=current");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as {
      groups: Array<{
        productId: string;
        bestOffer: { id: string };
      }>;
    };
    expect(offersBody.groups).toHaveLength(OFFER_COUNT);

    // 3. Add all 120 offers to Shopping List -> GET /api/shopping-list + POST /api/trip-plan/optimize
    for (const group of offersBody.groups) {
      const addRes = await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: group.bestOffer.id,
          quantity: 1,
        }),
      });
      expect(addRes.status).toBe(201);
    }

    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { entries: unknown[] };
    expect(listBody.entries).toHaveLength(OFFER_COUNT);

    const tripPlanRes = await app.request("/api/trip-plan/optimize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxChains: 2 }),
    });
    expect(tripPlanRes.status).toBe(200);
    const tripPlanBody = (await tripPlanRes.json()) as {
      recommendedPlan: { coveredEntryCount: number } | null;
    };
    expect(tripPlanBody.recommendedPlan?.coveredEntryCount).toBe(OFFER_COUNT);

    // 4. Verify WatchEvaluator matched the ingested offer across >110 offerIds
    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as { matches: unknown[] };
    expect(matchesBody.matches).toHaveLength(1);
  });

  it("chunks IN(...) queries in AliasRulesService mergeProducts and reassign when >110 offers match", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const d1AppDb = createD1Database(createStrictFakeD1(seedDb.sqlite));
    const OFFER_COUNT = 115;

    // Seed 115 non-overlapping weekly circulars on rema-1000 each with the same-titled offer so matchingOfferIds > 100
    const baseStartMs = Date.parse("2024-09-14T23:00:00.000Z");
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const weekWindow = (idx: number) => ({
      validFrom: new Date(baseStartMs + idx * weekMs).toISOString(),
      validTo: new Date(baseStartMs + (idx + 1) * weekMs - 1000).toISOString(),
      publishedAt: new Date(
        baseStartMs + idx * weekMs - 3 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });

    const circularsList: ExternalCircular[] = Array.from(
      { length: OFFER_COUNT },
      (_, idx) => {
        const window = weekWindow(idx);
        return {
          source: "fake",
          externalId: `hist-c-${idx + 1}`,
          chainExternalId: "rema-1000",
          label: `Uge ${idx + 1}`,
          validFrom: window.validFrom,
          validTo: window.validTo,
          publishedAt: window.publishedAt,
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: `hist-c-${idx + 1}` },
        };
      },
    );

    const offersByCircular: Record<string, ExternalOffer[]> = {};
    for (let idx = 0; idx < OFFER_COUNT; idx++) {
      const circId = `hist-c-${idx + 1}`;
      const window = weekWindow(idx);
      offersByCircular[circId] = [
        {
          source: "fake",
          externalId: `same-title-${idx + 1}`,
          circularExternalId: circId,
          chainExternalId: "rema-1000",
          title: "Kærgården Original 200 g",
          description: "200 g",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: window.validFrom,
          validTo: window.validTo,
          publishedAt: window.publishedAt,
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: {},
        },
      ];
    }
    // Add a second distinct product to merge into
    const firstWindow = weekWindow(0);
    offersByCircular["hist-c-1"]!.push({
      source: "fake",
      externalId: "target-prod-offer",
      circularExternalId: "hist-c-1",
      chainExternalId: "rema-1000",
      title: "Lurpak Smør 200 g",
      description: "200 g",
      totalPrice: 14,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: firstWindow.validFrom,
      validTo: firstWindow.validTo,
      publishedAt: firstWindow.publishedAt,
      circularPage: 2,
      rawQuantity: null,
      rawSnapshot: {},
    });

    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
      dataSource: createTestDataSource(
        { "rema-1000": circularsList },
        offersByCircular,
      ),
    });

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    const productsBody = (await (
      await app.request("/api/products")
    ).json()) as { products: Array<{ id: string; name: string }> };
    const kaergaarden = productsBody.products.find((p) =>
      p.name.includes("Kærgården"),
    );
    const lurpak = productsBody.products.find((p) => p.name.includes("Lurpak"));
    expect(kaergaarden).toBeDefined();
    expect(lurpak).toBeDefined();

    // Offer-level reassign across all 115 matching offers
    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: "rema-1000:fake:hist-c-1:same-title-1",
        targetCategoryId: "maelk-og-mejeri",
      }),
    });
    expect(reassignRes.status).toBe(201);
    const reassignBody = (await reassignRes.json()) as {
      affectedOfferCount: number;
    };
    expect(reassignBody.affectedOfferCount).toBe(OFFER_COUNT);

    // Product-level merge with 115 offers on sourceProduct
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: kaergaarden!.id,
        targetProductId: lurpak!.id,
      }),
    });
    expect(mergeRes.status).toBe(201);
    const mergeBody = (await mergeRes.json()) as {
      affectedOfferCount: number;
    };
    expect(mergeBody.affectedOfferCount).toBe(OFFER_COUNT);
  });

  it("deduplicates overlapping Circular Offers per Chain cleanly under strict D1 compatibility", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const d1AppDb = createD1Database(createStrictFakeD1(seedDb.sqlite));

    const weeklyFrom = "2026-11-28T23:00:00.000Z";
    const weeklyTo = "2026-12-05T22:59:59.000Z";
    const weekendFrom = "2026-12-03T23:00:00.000Z";
    const weekendTo = "2026-12-05T22:59:59.000Z";

    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-12-04T10:00:00.000Z"),
      dataSource: createTestDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-weekend",
              chainExternalId: "rema-1000",
              label: "Weekend",
              validFrom: weekendFrom,
              validTo: weekendTo,
              publishedAt: "2026-12-01T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-weekend" },
            },
            {
              source: "fake",
              externalId: "rema-weekly",
              chainExternalId: "rema-1000",
              label: "Ugeavis",
              validFrom: weeklyFrom,
              validTo: weeklyTo,
              publishedAt: "2026-11-25T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-weekly" },
            },
          ],
        },
        {
          "rema-weekend": [
            {
              source: "fake",
              externalId: "w-end",
              circularExternalId: "rema-weekend",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør 200 g",
              description: "200 g",
              totalPrice: 14,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: weekendFrom,
              validTo: weekendTo,
              publishedAt: "2026-12-01T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
          "rema-weekly": [
            {
              source: "fake",
              externalId: "w-all",
              circularExternalId: "rema-weekly",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør 200 g",
              description: "200 g",
              totalPrice: 14,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: weeklyFrom,
              validTo: weeklyTo,
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: {},
            },
          ],
        },
      ),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      totalOffersIngested: number;
      chains: Array<{ chainId: string; offersCount: number }>;
    };
    expect(syncBody.totalOffersIngested).toBe(1);
    expect(
      syncBody.chains.find((c) => c.chainId === "rema-1000")?.offersCount,
    ).toBe(1);

    const offersRes = await app.request("/api/offers?window=current");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as {
      meta: { totalOffers: number };
      groups: Array<{ bestOffer: { id: string } }>;
    };
    expect(offersBody.meta.totalOffers).toBe(1);
    expect(offersBody.groups[0]?.bestOffer.id).toBe(
      "rema-1000:fake:rema-weekly:w-all",
    );
  });

  it("reconciles >110 pre-existing duplicate Offers, Shopping List entries, and Watch Matches and preserves canonical IDs across syncs under strict D1 limits", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

    const fakeD1 = createStrictFakeD1(seedDb.sqlite);
    const batchSizes: number[] = [];
    const trackedD1: D1DatabaseLike = {
      prepare: (q) => fakeD1.prepare(q),
      exec: fakeD1.exec ? (q) => fakeD1.exec!(q) : undefined,
      async batch<T = unknown>(statements: readonly D1PreparedStatementLike[]) {
        batchSizes.push(statements.length);
        return fakeD1.batch<T>(statements);
      },
    };
    const d1AppDb = createD1Database(trackedD1);

    const PAIR_COUNT = 115;
    const weeklyFrom = "2026-11-28T23:00:00.000Z";
    const weeklyTo = "2026-12-05T22:59:59.000Z";
    const weekendFrom = "2026-12-03T23:00:00.000Z";
    const weekendTo = "2026-12-06T22:59:59.000Z";
    const nowIso = "2026-11-25T10:00:00.000Z";

    // Seed 2 circulars + 115 duplicate offer pairs (230 offer rows) directly in SQLite
    seedDb.sqlite
      .prepare(
        `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from, valid_to, published_at, is_non_food, offer_count, raw_snapshot, first_synced_at, last_synced_at)
         VALUES (?, 'rema-1000', 'fake', ?, ?, ?, ?, ?, 0, ?, '{}', ?, ?)`,
      )
      .run("fake:pre-weekly", "pre-weekly", "Ugeavis", weeklyFrom, weeklyTo, nowIso, PAIR_COUNT, nowIso, nowIso);
    seedDb.sqlite
      .prepare(
        `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from, valid_to, published_at, is_non_food, offer_count, raw_snapshot, first_synced_at, last_synced_at)
         VALUES (?, 'rema-1000', 'fake', ?, ?, ?, ?, ?, 0, ?, '{}', ?, ?)`,
      )
      .run("fake:pre-weekend", "pre-weekend", "Weekend", weekendFrom, weeklyTo, "2026-12-01T10:00:00.000Z", PAIR_COUNT, nowIso, nowIso);

    const insertProduct = seedDb.sqlite.prepare(
      `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 'kolonial-og-konserves', ?, ?)`,
    );
    const insertOfferRow = seedDb.sqlite.prepare(
      `INSERT INTO offers (
        id, chain_id, circular_id, source, external_id, title, description,
        total_price, pre_price, currency, image_url, valid_from, valid_to, published_at,
        circular_page, is_non_food, category_id, brand,
        unit_price_min, unit_price_max, standard_unit, min_buy_quantity, pack_size_display,
        raw_quantity_json, raw_snapshot, first_synced_at, last_synced_at
      ) VALUES (?, 'rema-1000', ?, 'fake', ?, ?, '500 g', ?, NULL, 'DKK', NULL, ?, ?, ?, 1, 0, 'kolonial-og-konserves', NULL, ?, ?, 'kg', 1, '500 g', NULL, '{}', ?, ?)`,
    );
    const insertLink = seedDb.sqlite.prepare(
      "INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)",
    );
    /** Inserts an Offer, linked to the Product given after its published time. */
    const insertOffer = {
      run: (...params: Array<string | number>) => {
        const [productId] = params.splice(8, 1);
        insertOfferRow.run(...params);
        insertLink.run(params[0], productId);
      },
    };
    const insertShoppingEntry = seedDb.sqlite.prepare(
      `INSERT INTO shopping_list_entries (kind, label, quantity, checked, selected_offer_id, product_id, category_id, created_at, updated_at)
       VALUES ('offer', ?, 1, 0, ?, ?, 'kolonial-og-konserves', ?, ?)`,
    );

    const insertWatch = seedDb.sqlite.prepare(
      `INSERT INTO watches (name, target_type, target_category_id, condition_type, is_active, created_at, updated_at)
       VALUES ('Kolonial Watch', 'category', 'kolonial-og-konserves', 'any', 1, ?, ?)`,
    );
    const watchId = Number(insertWatch.run(nowIso, nowIso).lastInsertRowid);
    const insertWatchMatch = seedDb.sqlite.prepare(
      `INSERT INTO watch_matches (watch_id, offer_id, is_seen, seen_at, matched_at)
       VALUES (?, ?, ?, ?, ?)`,
    );

    const toAlphaCode = (n: number): string => {
      const a = String.fromCharCode(97 + Math.floor(n / (26 * 26)));
      const b = String.fromCharCode(97 + (Math.floor(n / 26) % 26));
      const c = String.fromCharCode(97 + (n % 26));
      return `${a}${b}${c}`;
    };

    const nextSyncOffers: ExternalOffer[] = [];
    for (let idx = 0; idx < PAIR_COUNT; idx += 1) {
      const code = toAlphaCode(idx);
      const productId = `prod:bulk-dup-${code}`;
      const title = `Bulk dup ${code} 500 g`;
      const price = 10 + (idx % 25);
      const unitPrice = price * 2;
      const winnerId = `rema-1000:fake:pre-weekly:w-${idx + 1}`;
      const redundantId = `rema-1000:fake:pre-weekend:d-${idx + 1}`;

      insertProduct.run(productId, title, `bulk-dup-${code}`, nowIso, nowIso);
      insertOffer.run(
        winnerId,
        "fake:pre-weekly",
        `w-${idx + 1}`,
        title,
        price,
        weeklyFrom,
        weeklyTo,
        "2026-11-25T10:00:00.000Z",
        productId,
        unitPrice,
        unitPrice,
        nowIso,
        nowIso,
      );
      insertOffer.run(
        redundantId,
        "fake:pre-weekend",
        `d-${idx + 1}`,
        title,
        price,
        weekendFrom,
        weeklyTo,
        "2026-12-01T10:00:00.000Z",
        productId,
        unitPrice,
        unitPrice,
        nowIso,
        nowIso,
      );

      insertShoppingEntry.run(title, redundantId, productId, nowIso, nowIso);
      insertWatchMatch.run(watchId, winnerId, 0, null, "2026-11-26T10:00:00.000Z");
      insertWatchMatch.run(
        watchId,
        redundantId,
        1,
        "2026-12-02T09:00:00.000Z",
        "2026-12-01T10:00:00.000Z",
      );

      nextSyncOffers.push({
        source: "fake",
        externalId: `ext-next-${idx + 1}`,
        circularExternalId: "rema-next-weekend",
        chainExternalId: "rema-1000",
        title,
        description: "500 g",
        totalPrice: price,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: weekendFrom,
        validTo: weekendTo,
        publishedAt: "2026-12-02T10:00:00.000Z",
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: {},
      });
    }

    const app = createApp({
      db: d1AppDb,
      clock: () => new Date("2026-12-04T10:00:00.000Z"),
      dataSource: createTestDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-next-weekend",
              chainExternalId: "rema-1000",
              label: "Weekend Ekstra",
              validFrom: weekendFrom,
              validTo: weekendTo,
              publishedAt: "2026-12-02T10:00:00.000Z",
              isNonFood: false,
              offerCount: PAIR_COUNT,
              rawSnapshot: { id: "rema-next-weekend" },
            },
          ],
        },
        { "rema-next-weekend": nextSyncOffers },
      ),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    expect(batchSizes.length).toBeGreaterThan(1);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(40);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as {
      meta: { totalOffers: number };
      groups: Array<{ bestOffer: { id: string; validTo: string } }>;
    };
    expect(offersBody.meta.totalOffers).toBe(PAIR_COUNT);
    expect(
      offersBody.groups.every(
        (g) =>
          g.bestOffer.id.startsWith("rema-1000:fake:pre-weekly:w-") &&
          g.bestOffer.validTo === weekendTo,
      ),
    ).toBe(true);

    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      entries: Array<{ selectedOfferId: string | null }>;
    };
    expect(listBody.entries).toHaveLength(PAIR_COUNT);
    expect(
      listBody.entries.every((e) =>
        e.selectedOfferId?.startsWith("rema-1000:fake:pre-weekly:w-"),
      ),
    ).toBe(true);

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as {
      matches: Array<{ offerId: string; isSeen: boolean }>;
    };
    expect(matchesBody.matches).toHaveLength(PAIR_COUNT);
    expect(
      matchesBody.matches.every(
        (m) =>
          m.offerId.startsWith("rema-1000:fake:pre-weekly:w-") &&
          m.isSeen === true,
      ),
    ).toBe(true);
  });

  it("runs BackfillService across >40 batches over strict Drizzle D1 adapter without BEGIN/COMMIT or db.sqlite", async () => {
    const seedDb = createDatabase(":memory:");
    closables.push(seedDb);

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
      offerCount: 50,
      rawSnapshot: "{}",
      firstSyncedAt: "2026-11-29T08:00:00.000Z",
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    });

    const productValues = Array.from({ length: 50 }, (_, idx) => ({
      id: `prod:skiveost-${idx + 1}`,
      name: `Skiveost Variant ${idx + 1}`,
      normalizedKey: `skiveost-variant-${idx + 1}`,
      brand: null,
      categoryId: "kolonial-og-konserves",
      createdAt: "2026-11-29T08:00:00.000Z",
      updatedAt: "2026-11-29T08:00:00.000Z",
    }));
    await seedDb.db.insert(schema.products).values(productValues);

    const offerValues = Array.from({ length: 50 }, (_, idx) => ({
      id: `rema-1000:fake:rema-w49:o-${idx + 1}`,
      chainId: "rema-1000",
      circularId: "fake:rema-w49",
      source: "fake",
      externalId: `o-${idx + 1}`,
      // The first nine Offers share one title, so the backfill merges eight of
      // them away as duplicates of one Offer.
      title: idx < 9 ? "Skiveost Variant" : `Skiveost Variant ${idx + 1}`,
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
      productId: `prod:skiveost-${idx + 1}`,
      categoryId: "kolonial-og-konserves",
      brand: null,
      unitPriceMin: 10,
      unitPriceMax: 50,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "500 g",
      rawQuantityJson: null,
      rawSnapshot: "{}",
      firstSyncedAt: `2026-11-29T08:${String(idx).padStart(2, "0")}:00.000Z`,
      lastSyncedAt: "2026-11-29T08:00:00.000Z",
    }));
    await seedDb.db.insert(schema.offers).values(offerValues);

    const fakeD1 = createStrictFakeD1(seedDb.sqlite);
    const d1AppDb = createD1Database(fakeD1);
    expect((d1AppDb as { sqlite?: unknown }).sqlite).toBeUndefined();

    const backfill = new BackfillService({
      db: d1AppDb,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const dryReport = await backfill.run({ dryRun: true });
    expect(dryReport.summary.hasChanges).toBe(true);
    // Updated and merged-away Offers are counted separately and add up to all 50.
    expect(dryReport.summary.offersUpdatedCount).toBe(42);
    expect(dryReport.summary.duplicateOffersMergedCount).toBe(8);

    const applyReport = await backfill.run({ dryRun: false });
    expect(applyReport.summary.offersUpdatedCount).toBe(42);
    expect(applyReport.summary.duplicateOffersMergedCount).toBe(8);
    expect(applyReport.summary.categoryChangesCount).toBe(50);
    expect(applyReport.summary.unitPriceChangesCount).toBe(50);
    expect(seedDb.sqlite.pragma("foreign_key_check")).toEqual([]);

    const secondReport = await backfill.run({ dryRun: false });
    expect(secondReport.summary.hasChanges).toBe(false);
    expect(secondReport.summary.offersUpdatedCount).toBe(0);
  });

  it("links Offers through offer_products alone through sync, Alias Rules over >100 Offers, and backfill on a database built from the D1 migrations, which drop offers.product_id (#109)", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    sqlite.pragma("foreign_keys = ON");
    const fakeD1 = createStrictFakeD1(sqlite);
    await fakeD1.exec!(readAllD1MigrationsSql());
    const d1AppDb = createD1Database(fakeD1);
    const clock = () => new Date("2026-11-30T10:00:00.000Z");
    expect(offerColumns(sqlite)).not.toContain("product_id");
    const offerIndexes = (
      sqlite.prepare("PRAGMA index_list(offers)").all() as Array<{ name: string }>
    ).map((idx) => idx.name);
    expect(offerIndexes).not.toContain("offers_product_id_idx");
    expect(offerIndexes).not.toContain("offers_product_valid_to_idx");



    const OFFER_COUNT = 115;
    const baseStartMs = Date.parse("2024-09-14T23:00:00.000Z");
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const circularsList: ExternalCircular[] = [];
    const offersByCircular: Record<string, ExternalOffer[]> = {};
    for (let idx = 0; idx < OFFER_COUNT; idx++) {
      const externalId = `links-c-${idx + 1}`;
      const window = {
        validFrom: new Date(baseStartMs + idx * weekMs).toISOString(),
        validTo: new Date(baseStartMs + (idx + 1) * weekMs - 1000).toISOString(),
        publishedAt: new Date(baseStartMs + idx * weekMs - 3 * 86_400_000).toISOString(),
      };
      circularsList.push({
        source: "fake",
        externalId,
        chainExternalId: "rema-1000",
        label: `Uge ${idx + 1}`,
        ...window,
        isNonFood: false,
        offerCount: idx === 0 ? 2 : 1,
        rawSnapshot: { id: externalId },
      });
      const base = {
        source: "fake",
        circularExternalId: externalId,
        chainExternalId: "rema-1000",
        description: "200 g",
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        ...window,
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: {},
      };
      offersByCircular[externalId] = [
        {
          ...base,
          externalId: `kaergaarden-${idx + 1}`,
          title: "Kærgården Original 200 g",
          totalPrice: 12,
        },
        ...(idx === 0
          ? [
              {
                ...base,
                externalId: "lurpak-1",
                title: "Lurpak Smør 200 g",
                totalPrice: 14,
              },
            ]
          : []),
      ];
    }

    const app = createApp({
      db: d1AppDb,
      clock,
      dataSource: createTestDataSource(
        { "rema-1000": circularsList },
        offersByCircular,
      ),
    });

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    expect(oneLinkPerOffer(sqlite)).toHaveLength(OFFER_COUNT + 1);

    const lurpakProductId = (
      sqlite
        .prepare(
          `SELECT offer_products.product_id AS productId FROM offer_products
           INNER JOIN offers ON offers.id = offer_products.offer_id
           WHERE offers.external_id = 'lurpak-1'`,
        )
        .get() as { productId: string }
    ).productId;
    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: "rema-1000:fake:links-c-1:kaergaarden-1",
        targetProductId: lurpakProductId,
      }),
    });
    expect(reassignRes.status).toBe(201);
    const afterReassign = oneLinkPerOffer(sqlite);
    expect(afterReassign).toHaveLength(OFFER_COUNT + 1);
    expect(
      afterReassign.every((row) => row.productId === lurpakProductId),
    ).toBe(true);

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    oneLinkPerOffer(sqlite);

    await new BackfillService({ db: d1AppDb, clock }).run({ dryRun: false });
    expect(oneLinkPerOffer(sqlite)).toHaveLength(OFFER_COUNT + 1);
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
  });
});
