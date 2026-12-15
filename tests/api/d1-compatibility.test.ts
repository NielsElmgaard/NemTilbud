import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import {
  createDatabase,
  createD1Database,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
} from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";

const FORBIDDEN_D1_SQL = /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA)\b/i;

function createStrictFakeD1(sqlite: Database.Database): D1DatabaseLike {
  function assertAllowedSql(sqlText: string): void {
    if (FORBIDDEN_D1_SQL.test(sqlText)) {
      throw new Error(
        `D1 rejected forbidden SQL statement: ${sqlText}`,
      );
    }
  }

  function executeStatement(
    sqlText: string,
    params: unknown[],
  ): D1ResultLike<Record<string, unknown>> {
    assertAllowedSql(sqlText);
    const stmt = sqlite.prepare(sqlText);
    if (stmt.reader) {
      const results = stmt.all(...params) as Record<string, unknown>[];
      return {
        success: true,
        results,
        meta: {
          changes: 0,
          duration: 0,
          last_row_id: 0,
          changed_db: false,
          size_after: 0,
          rows_read: results.length,
          rows_written: 0,
        },
      };
    }

    const info = stmt.run(...params);
    return {
      success: true,
      results: [],
      meta: {
        changes: info.changes,
        duration: 0,
        last_row_id: Number(info.lastInsertRowid),
        changed_db: info.changes > 0,
        size_after: 0,
        rows_read: 0,
        rows_written: info.changes,
      },
    };
  }

  function makePreparedStatement(
    sqlText: string,
    boundParams: unknown[] = [],
  ): D1PreparedStatementLike & {
    _sqlText: string;
    _boundParams: unknown[];
  } {
    assertAllowedSql(sqlText);
    return {
      _sqlText: sqlText,
      _boundParams: boundParams,
      bind(...values: unknown[]) {
        return makePreparedStatement(sqlText, values);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const res = executeStatement(sqlText, boundParams);
        const firstRow = res.results[0];
        if (!firstRow) {
          return null;
        }
        if (colName !== undefined) {
          return (firstRow[colName] as T | undefined) ?? null;
        }
        return firstRow as T;
      },
      async run(): Promise<D1ResultLike> {
        return executeStatement(sqlText, boundParams);
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        return executeStatement(sqlText, boundParams) as D1ResultLike<T>;
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        assertAllowedSql(sqlText);
        const stmt = sqlite.prepare(sqlText);
        return stmt.raw(true).all(...boundParams) as T[];
      },
    };
  }

  return {
    prepare(query: string) {
      return makePreparedStatement(query);
    },
    async batch<T = unknown>(
      statements: readonly D1PreparedStatementLike[],
    ): Promise<D1ResultLike<T>[]> {
      const runBatch = sqlite.transaction(() =>
        statements.map((statement) => {
          const internal = statement as unknown as {
            _sqlText: string;
            _boundParams: unknown[];
          };
          return executeStatement(
            internal._sqlText,
            internal._boundParams,
          ) as D1ResultLike<T>;
        }),
      );
      return runBatch();
    },
    async exec(query: string) {
      assertAllowedSql(query);
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
}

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
});
