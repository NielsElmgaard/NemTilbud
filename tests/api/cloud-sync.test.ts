import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.js";
import { runD1CliSync } from "../../src/server/cli/sync-d1.js";
import { createDatabase } from "../../src/server/db/client.js";
import {
  createD1Database,
  type D1DatabaseLike,
} from "../../src/server/db/database.js";
import { createD1HttpClient } from "../../src/server/db/d1-http-client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import {
  createGitHubActionsSyncDispatcher,
  type SyncDispatcher,
  type SyncDispatchInput,
} from "../../src/server/ingestion/sync-dispatcher.js";
import worker, { type Env } from "../../src/server/worker.js";
import type {
  OffersResponse,
  SyncRunResponse,
  SyncStatusResponse,
} from "../../src/shared/types.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";

function createEmptyDataSource(): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(): Promise<ExternalCircular[]> {
      return [];
    },
    async fetchOffers(): Promise<ExternalOffer[]> {
      return [];
    },
  };
}

describe("GitHubActionsSyncDispatcher", () => {
  it("dispatches workflow_dispatch with bearer auth, GitHub JSON accept header, and nemtilbud-worker user-agent", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      requests.push({
        url: typeof input === "string" ? input : input.toString(),
        init,
      });
      return new Response(null, { status: 204 });
    };

    const dispatcher = createGitHubActionsSyncDispatcher({
      token: "ghp_secret_token",
      repository: "NielsElmgaard/NemTilbud",
      fetchImpl: fakeFetch,
    });

    await dispatcher.dispatchSync({ runId: 42, trigger: "manual" });

    expect(requests).toHaveLength(1);
    const req = requests[0]!;
    expect(req.url).toBe(
      "https://api.github.com/repos/NielsElmgaard/NemTilbud/actions/workflows/sync.yml/dispatches",
    );
    expect(req.init?.method).toBe("POST");

    const headers = new Headers(req.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer ghp_secret_token");
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("user-agent")).toBe("nemtilbud-worker");

    expect(JSON.parse(String(req.init?.body))).toEqual({
      ref: "main",
      inputs: {
        sync_run_id: "42",
        trigger: "manual",
      },
    });
  });

  it("throws a clear error when GitHub workflow_dispatch returns a non-OK status", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "Bad credentials" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    const dispatcher = createGitHubActionsSyncDispatcher({
      token: "bad-token",
      repository: "NielsElmgaard/NemTilbud",
      workflowId: "custom-sync.yml",
      ref: "production",
      fetchImpl: fakeFetch,
    });

    await expect(
      dispatcher.dispatchSync({ runId: 7, trigger: "auto" }),
    ).rejects.toThrow(/401/);
  });
});

describe("Cloud async sync API seam (POST /api/sync & GET /api/sync/status)", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("queues a running sync, dispatches externally, returns 202 Accepted, and prevents duplicate concurrent runs", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    let now = new Date("2026-12-01T10:00:00.000Z");
    const dispatches: SyncDispatchInput[] = [];
    const fakeDispatcher: SyncDispatcher = {
      async dispatchSync(input) {
        dispatches.push(input);
      },
    };

    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => now,
      syncDispatcher: fakeDispatcher,
    });

    const initialStatusRes = await app.request("/api/sync/status");
    expect(initialStatusRes.status).toBe(200);
    const initialStatus = (await initialStatusRes.json()) as SyncStatusResponse;
    expect(initialStatus.isRunning).toBe(false);
    expect(initialStatus.latestRun).toBeNull();
    expect(initialStatus.isStale).toBe(true);
    expect(initialStatus.autoSyncOnStale).toBe(false);

    const firstRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trigger: "manual" }),
    });
    expect(firstRes.status).toBe(202);
    const firstBody = (await firstRes.json()) as SyncRunResponse;
    expect(firstBody.status).toBe("running");
    expect(firstBody.trigger).toBe("manual");
    expect(firstBody.finishedAt).toBeNull();
    expect(firstBody.syncRunId).toBeGreaterThan(0);
    expect(dispatches).toEqual([{ runId: firstBody.syncRunId, trigger: "manual" }]);

    const runningStatusRes = await app.request("/api/sync/status");
    expect(runningStatusRes.status).toBe(200);
    const runningStatus = (await runningStatusRes.json()) as SyncStatusResponse;
    expect(runningStatus.isRunning).toBe(true);
    expect(runningStatus.latestRun).toEqual({
      id: firstBody.syncRunId,
      status: "running",
      trigger: "manual",
      startedAt: "2026-12-01T10:00:00.000Z",
      finishedAt: null,
      errorMessage: null,
    });

    // Duplicate tap 30 seconds later must return 202 with active run WITHOUT dispatching again
    now = new Date("2026-12-01T10:00:30.000Z");
    const duplicateRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trigger: "manual" }),
    });
    expect(duplicateRes.status).toBe(202);
    const duplicateBody = (await duplicateRes.json()) as SyncRunResponse;
    expect(duplicateBody.syncRunId).toBe(firstBody.syncRunId);
    expect(duplicateBody.status).toBe("running");
    expect(dispatches).toHaveLength(1);
  });

  it("marks the run failed and returns 502 if dispatchSync fails, and recovers stale running runs (>15 min)", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    let now = new Date("2026-12-01T10:00:00.000Z");
    let shouldFail = true;
    const dispatches: SyncDispatchInput[] = [];
    const fakeDispatcher: SyncDispatcher = {
      async dispatchSync(input) {
        dispatches.push(input);
        if (shouldFail) {
          throw new Error("GitHub API unreachable");
        }
      },
    };

    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => now,
      syncDispatcher: fakeDispatcher,
    });

    const failedRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trigger: "manual" }),
    });
    expect(failedRes.status).toBe(502);
    const failedBody = (await failedRes.json()) as { error: string };
    expect(failedBody.error).toContain("GitHub API unreachable");

    const statusAfterFail = (await (
      await app.request("/api/sync/status")
    ).json()) as SyncStatusResponse;
    expect(statusAfterFail.isRunning).toBe(false);
    expect(statusAfterFail.latestRun).toMatchObject({
      status: "failed",
      trigger: "manual",
      errorMessage: "GitHub API unreachable",
    });

    // Retry succeeds -> queues a new running row
    shouldFail = false;
    now = new Date("2026-12-01T10:01:00.000Z");
    const retryRes = await app.request("/api/sync", { method: "POST" });
    expect(retryRes.status).toBe(202);
    const retryBody = (await retryRes.json()) as SyncRunResponse;
    expect(retryBody.syncRunId).toBeGreaterThan(1);
    expect(retryBody.status).toBe("running");

    // Advance 16 minutes -> active running row is now stale, so status is no longer running and a new sync can dispatch
    now = new Date("2026-12-01T10:17:00.000Z");
    const staleStatus = (await (
      await app.request("/api/sync/status")
    ).json()) as SyncStatusResponse;
    expect(staleStatus.isRunning).toBe(false);

    const freshRes = await app.request("/api/sync", { method: "POST" });
    expect(freshRes.status).toBe(202);
    const freshBody = (await freshRes.json()) as SyncRunResponse;
    expect(freshBody.syncRunId).toBeGreaterThan(retryBody.syncRunId);
    expect(dispatches).toHaveLength(3);
  });

  it("keeps local synchronous POST /api/sync returning 200 when no syncDispatcher is configured", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;
    expect(syncBody.status).toBe("completed");
    expect(syncBody.finishedAt).toBe("2026-12-01T10:00:00.000Z");

    const status = (await (
      await app.request("/api/sync/status")
    ).json()) as SyncStatusResponse;
    expect(status.isRunning).toBe(false);
    expect(status.autoSyncOnStale).toBe(true);
    expect(status.latestRun).toMatchObject({
      id: syncBody.syncRunId,
      status: "completed",
      trigger: "manual",
      errorMessage: null,
    });
  });

  it("wires GITHUB_SYNC_TOKEN and GITHUB_REPOSITORY in worker.fetch to dispatch workflow_dispatch on POST /api/sync", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    // Use an in-memory strict D1-compatible DB backed by migrations/d1/0001_initial.sql
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    const migrationSql = readAllD1MigrationsSql();
    sqlite.exec(migrationSql);

    const d1Adapter = createSqliteBackedFakeD1(sqlite);
    const githubCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      githubCalls.push({ url, body: String(init?.body ?? "") });
      return new Response(null, { status: 204 });
    });

    try {
      const env: Env = {
        DB: d1Adapter,
        GITHUB_SYNC_TOKEN: "ghp_worker_token",
        GITHUB_REPOSITORY: "NielsElmgaard/NemTilbud",
      };

      const res = await worker.fetch(
        new Request("https://nemtilbud.example.workers.dev/api/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trigger: "manual" }),
        }),
        env,
      );

      expect(res.status).toBe(202);
      expect(githubCalls).toHaveLength(1);
      expect(githubCalls[0]!.url).toBe(
        "https://api.github.com/repos/NielsElmgaard/NemTilbud/actions/workflows/sync.yml/dispatches",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function createSqliteBackedFakeD1(sqlite: Database.Database): D1DatabaseLike {
  function runSql(sqlText: string, params: unknown[]) {
    const stmt = sqlite.prepare(sqlText);
    if (stmt.reader) {
      const results = stmt.all(...params) as Record<string, unknown>[];
      return {
        success: true,
        results,
        meta: { changes: 0, last_row_id: 0 },
      };
    }
    const info = stmt.run(...params);
    return {
      success: true,
      results: [],
      meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid) },
    };
  }

  function makeStmt(sqlText: string, params: unknown[] = []) {
    return {
      _sqlText: sqlText,
      _params: params,
      bind(...values: unknown[]) {
        return makeStmt(sqlText, values);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const res = runSql(sqlText, params);
        const row = res.results[0];
        if (!row) return null;
        return (colName !== undefined ? row[colName] : row) as T | null;
      },
      async run() {
        return runSql(sqlText, params);
      },
      async all<T = Record<string, unknown>>() {
        return runSql(sqlText, params) as {
          success: boolean;
          results: T[];
          meta: { changes: number; last_row_id: number };
        };
      },
      async raw<T = unknown[]>() {
        return sqlite.prepare(sqlText).raw(true).all(...params) as T[];
      },
    };
  }

  return {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch<T = unknown>(statements: readonly any[]) {
      return sqlite.transaction(() =>
        statements.map((s) => runSql(s._sqlText, s._params)),
      )() as any;
    },
  };
}

function createD1HttpStubFetch(sqlite: Database.Database): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== "Bearer cf-api-token") {
      return new Response(
        JSON.stringify({
          success: false,
          errors: [{ code: 10000, message: "Authentication error" }],
          result: [],
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      );
    }

    const body = JSON.parse(String(init?.body ?? "{}")) as {
      sql?: string;
      params?: unknown[];
      batch?: Array<{ sql: string; params?: unknown[] }>;
    };

    const execSingle = (sqlText: string, params: unknown[] = [], isRaw = false) => {
      const stmt = sqlite.prepare(sqlText);
      if (stmt.reader) {
        if (isRaw) {
          const columns = stmt.columns().map((c) => c.name);
          const rows = stmt.raw(true).all(...params) as unknown[][];
          return {
            success: true,
            results: { columns, rows },
            meta: { changes: 0, last_row_id: 0 },
          };
        }
        const results = stmt.all(...params) as Record<string, unknown>[];
        return {
          success: true,
          results,
          meta: { changes: 0, last_row_id: 0 },
        };
      }
      const info = stmt.run(...params);
      return {
        success: true,
        results: isRaw ? { columns: [], rows: [] } : [],
        meta: {
          changes: info.changes,
          last_row_id: Number(info.lastInsertRowid),
        },
      };
    };

    if (url.endsWith("/raw")) {
      return new Response(
        JSON.stringify({
          success: true,
          errors: [],
          result: [execSingle(body.sql ?? "", body.params ?? [], true)],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.endsWith("/query")) {
      if (Array.isArray(body.batch)) {
        const results = sqlite.transaction(() =>
          body.batch!.map((item) => execSingle(item.sql, item.params ?? [], false)),
        )();
        return new Response(
          JSON.stringify({ success: true, errors: [], result: results }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          errors: [],
          result: [execSingle(body.sql ?? "", body.params ?? [], false)],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    return new Response("Not found", { status: 404 });
  };
}

describe("Cloudflare D1 HTTP adapter and sync:d1 CLI seam", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("executes Drizzle queries and batches over Cloudflare D1 REST API and surfaces API errors", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    const migrationSql = readAllD1MigrationsSql();
    sqlite.exec(migrationSql);

    const d1Http = createD1HttpClient({
      accountId: "acc-123",
      databaseId: "db-456",
      apiToken: "cf-api-token",
      fetchImpl: createD1HttpStubFetch(sqlite),
    });

    const app = createApp({
      db: createD1Database(d1Http),
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    const chainsRes = await app.request("/api/chains");
    expect(chainsRes.status).toBe(200);
    const chainsBody = (await chainsRes.json()) as {
      chains: Array<{ id: string }>;
    };
    expect(chainsBody.chains).toHaveLength(5);

    const badClient = createD1HttpClient({
      accountId: "acc-123",
      databaseId: "db-456",
      apiToken: "wrong-token",
      fetchImpl: createD1HttpStubFetch(sqlite),
    });
    await expect(badClient.prepare("SELECT 1").all()).rejects.toThrow(/403/);
  });

  it("adopts queued running sync_runs row from POST /api/sync via runD1CliSync, ingests offers, and transitions status to completed", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    const migrationSql = readAllD1MigrationsSql();
    sqlite.exec(migrationSql);

    const d1Http = createD1HttpClient({
      accountId: "acc-123",
      databaseId: "db-456",
      apiToken: "cf-api-token",
      fetchImpl: createD1HttpStubFetch(sqlite),
    });
    const db = createD1Database(d1Http);

    let now = new Date("2026-12-01T10:00:00.000Z");
    const dispatches: SyncDispatchInput[] = [];
    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => now,
      syncDispatcher: {
        async dispatchSync(input) {
          dispatches.push(input);
        },
      },
    });

    // 1. UI triggers cloud POST /api/sync -> queued as running
    const dispatchRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trigger: "manual" }),
    });
    expect(dispatchRes.status).toBe(202);
    const dispatchBody = (await dispatchRes.json()) as SyncRunResponse;
    expect(dispatches).toHaveLength(1);

    // 2. GitHub Actions runner executes runD1CliSync adopting the queued runId
    now = new Date("2026-12-01T10:00:25.000Z");
    const dataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds) {
        if (!chainExternalIds.includes("rema-1000")) return [];
        return [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "Uge 49",
            validFrom: "2026-11-30T00:00:00.000Z",
            validTo: "2026-12-06T23:59:59.000Z",
            publishedAt: "2026-11-28T08:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "rema-w49" },
          },
        ];
      },
      async fetchOffers(circularExternalId) {
        if (circularExternalId !== "rema-w49") return [];
        return [
          {
            source: "fake",
            externalId: "offer-lurpak",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            description: "200 g",
            totalPrice: 12,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-30T00:00:00.000Z",
            validTo: "2026-12-06T23:59:59.000Z",
            publishedAt: "2026-11-28T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "offer-lurpak" },
          },
        ];
      },
    };

    const cliResult = await runD1CliSync({
      accountId: "acc-123",
      databaseId: "db-456",
      apiToken: "cf-api-token",
      fetchImpl: createD1HttpStubFetch(sqlite),
      dataSource,
      clock: () => now,
      runId: dispatchBody.syncRunId,
      trigger: "manual",
      silent: true,
    });

    expect(cliResult.syncRunId).toBe(dispatchBody.syncRunId);
    expect(cliResult.status).toBe("completed");
    expect(cliResult.totalOffersIngested).toBe(1);

    const status = (await (
      await app.request("/api/sync/status")
    ).json()) as SyncStatusResponse;
    expect(status.isRunning).toBe(false);
    expect(status.autoSyncOnStale).toBe(false);
    expect(status.latestRun).toMatchObject({
      id: dispatchBody.syncRunId,
      status: "completed",
      trigger: "manual",
      finishedAt: "2026-12-01T10:00:25.000Z",
      errorMessage: null,
    });

    const offers = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    expect(offers.groups.some((g) => g.bestOffer.title === "Lurpak Smør")).toBe(
      true,
    );

    // 3. Nightly scheduled run with no queued running row inserts a new scheduled run
    now = new Date("2026-12-02T03:00:00.000Z");
    const scheduledResult = await runD1CliSync({
      accountId: "acc-123",
      databaseId: "db-456",
      apiToken: "cf-api-token",
      fetchImpl: createD1HttpStubFetch(sqlite),
      dataSource,
      clock: () => now,
      trigger: "scheduled",
      silent: true,
    });
    expect(scheduledResult.syncRunId).toBeGreaterThan(dispatchBody.syncRunId);
    expect(scheduledResult.trigger).toBe("scheduled");
    expect(scheduledResult.status).toBe("completed");
  });

  it("stores variants from the app API in D1 when ETILBUDSAVIS_APP_API_KEY is set (#146)", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    sqlite.exec(readAllD1MigrationsSql());
    const window = {
      validFrom: "2026-11-30T00:00:00.000Z",
      validTo: "2026-12-06T23:59:59.000Z",
      publishedAt: "2026-11-28T08:00:00.000Z",
    };
    const appApiUrls: string[] = [];
    vi.stubEnv("ETILBUDSAVIS_APP_API_KEY", "test-key-not-real");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      appApiUrls.push(url);
      const { data } = JSON.parse(String(init.body)) as { data: string[] };
      return new Response(
        JSON.stringify({
          key: data[0],
          status: "success",
          value: [{ name: "LURPAK SMØR", unitSize: 200, unitSymbol: "gram" }],
        }),
      );
    });

    try {
      const result = await runD1CliSync({
        accountId: "acc-123",
        databaseId: "db-456",
        apiToken: "cf-api-token",
        fetchImpl: createD1HttpStubFetch(sqlite),
        dataSource: {
          sourceName: "fake",
          async fetchCirculars(chainIds) {
            return chainIds.includes("rema-1000")
              ? [
                  {
                    source: "fake",
                    externalId: "rema-w49",
                    chainExternalId: "rema-1000",
                    label: "Uge 49",
                    ...window,
                    isNonFood: false,
                    offerCount: 1,
                    rawSnapshot: {},
                  },
                ]
              : [];
          },
          async fetchOffers() {
            return [
              {
                source: "fake",
                externalId: "offer-lurpak",
                circularExternalId: "rema-w49",
                chainExternalId: "rema-1000",
                title: "Lurpak Smør",
                description: "200 g",
                totalPrice: 12,
                prePrice: null,
                currency: "DKK",
                imageUrl: null,
                ...window,
                circularPage: 1,
                rawQuantity: null,
                rawSnapshot: {},
              },
            ];
          },
        },
        clock: () => new Date("2026-12-01T10:00:00.000Z"),
        silent: true,
      });
      expect(result.status).toBe("completed");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }

    expect(appApiUrls).toEqual(["https://etilbudsavis.tjek.com/"]);
    expect(sqlite.prepare("SELECT variants_json AS v FROM offers").all()).toEqual([
      { v: '[{"name":"LURPAK SMØR","size":200,"unit":"gram","imageUrl":null}]' },
    ]);
  });
});
