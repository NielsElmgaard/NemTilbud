import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import * as esbuild from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import {
  createD1Database,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
} from "../../src/server/db/database.js";
import { INITIAL_CATEGORIES, INITIAL_CHAINS } from "../../src/server/db/seed.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import { registerNodeStaticAssets } from "../../src/server/node-static.js";
import worker, { type Env } from "../../src/server/worker.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";

const FORBIDDEN_D1_SQL =
  /\b(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA|sqlite_sequence)\b/i;

function createStrictFakeD1(sqlite: Database.Database): D1DatabaseLike {
  function assertAllowedSql(sqlText: string): void {
    const withoutComments = sqlText
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    if (FORBIDDEN_D1_SQL.test(withoutComments)) {
      throw new Error(`D1 rejected forbidden SQL statement: ${sqlText}`);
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

describe("Node static isolation and API 404 seam", () => {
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

  it("returns JSON 404 for unknown /api/* routes even without static file serving", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    const res = await app.request("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("serves static assets and SPA fallback via registerNodeStaticAssets while keeping /api/* as JSON 404", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);

    const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-static-"));
    tempDirs.push(staticDir);
    fs.writeFileSync(
      path.join(staticDir, "index.html"),
      "<!doctype html><html><body>NemTilbud SPA</body></html>",
      "utf8",
    );
    fs.writeFileSync(
      path.join(staticDir, "manifest.webmanifest"),
      JSON.stringify({ name: "NemTilbud" }),
      "utf8",
    );

    const app = createApp({
      db,
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });
    registerNodeStaticAssets(app, staticDir);

    const manifestRes = await app.request("/manifest.webmanifest");
    expect(manifestRes.status).toBe(200);
    expect(await manifestRes.json()).toEqual({ name: "NemTilbud" });

    const spaRes = await app.request("/indkoebsliste");
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain("NemTilbud SPA");

    const unknownApiRes = await app.request("/api/unknown");
    expect(unknownApiRes.status).toBe(404);
    expect(await unknownApiRes.json()).toEqual({ error: "Not found" });
  });
});

describe("D1 initial migration", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("applies migrations/d1/0001_initial.sql cleanly on an empty DB without forbidden D1 SQL and seeds Chains, Categories, and app_settings", async () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "migrations/d1/0001_initial.sql",
    );
    const migrationSql = fs.readFileSync(migrationPath, "utf8");

    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    const fakeD1 = createStrictFakeD1(sqlite);

    await fakeD1.exec!(migrationSql);
    // Applying seed statements again must be idempotent
    await fakeD1.exec!(migrationSql);

    const indexes = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as Array<{ name: string }>;
    const indexNames = new Set(indexes.map((row) => row.name));
    for (const expectedIndex of [
      "circulars_source_external_id_idx",
      "offers_chain_circular_external_id_idx",
      "offers_validity_idx",
      "offers_product_id_idx",
      "offers_product_valid_to_idx",
      "offers_category_id_idx",
      "alias_rules_scope_key_idx",
      "shopping_list_entries_checked_idx",
      "shopping_list_entries_offer_idx",
      "shopping_list_entries_product_idx",
      "watches_active_idx",
      "watch_matches_watch_offer_idx",
      "watch_matches_seen_idx",
      "watch_matches_matched_at_idx",
    ]) {
      expect(indexNames.has(expectedIndex)).toBe(true);
    }

    // Later migrations add columns that the API selects (e.g. member pricing).
    await fakeD1.exec!(
      fs.readFileSync(
        path.resolve(process.cwd(), "migrations/d1/0002_member_pricing.sql"),
        "utf8",
      ),
    );

    const app = createApp({
      db: createD1Database(fakeD1),
      dataSource: createEmptyDataSource(),
      clock: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    const chainsRes = await app.request("/api/chains");
    expect(chainsRes.status).toBe(200);
    const chainsBody = (await chainsRes.json()) as {
      chains: Array<{ id: string; name: string }>;
    };
    expect(chainsBody.chains.map((c) => c.id)).toEqual(
      INITIAL_CHAINS.map((c) => c.id),
    );

    const categoriesRes = await app.request("/api/categories");
    expect(categoriesRes.status).toBe(200);
    const categoriesBody = (await categoriesRes.json()) as {
      categories: Array<{ id: string; name: string }>;
    };
    expect(categoriesBody.categories.map((c) => c.id)).toEqual(
      INITIAL_CATEGORIES.map((c) => c.id),
    );

    const settingsRes = await app.request("/api/settings");
    expect(settingsRes.status).toBe(200);
    expect(await settingsRes.json()).toMatchObject({
      defaultChainIds: INITIAL_CHAINS.map((c) => c.id),
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
    });

    const listRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "free_text", label: "Mælk", quantity: 1 }),
    });
    expect(listRes.status).toBe(201);
  });
});

describe("Cloudflare Worker entrypoint", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  it("routes /api/* through Hono + D1 with APP_PASSWORD auth, returns JSON 404 for unknown /api/*, and delegates non-API routes to ASSETS", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    const fakeD1 = createStrictFakeD1(sqlite);
    const migrationSql = readAllD1MigrationsSql();
    await fakeD1.exec!(migrationSql);

    const assetRequests: string[] = [];
    const env: Env = {
      DB: fakeD1,
      APP_PASSWORD: "worker-secret-password",
      SESSION_SECRET: "worker-session-secret",
      ASSETS: {
        async fetch(request: Request): Promise<Response> {
          const url = new URL(request.url);
          assetRequests.push(url.pathname);
          if (url.pathname === "/manifest.webmanifest") {
            return new Response(JSON.stringify({ name: "NemTilbud" }), {
              status: 200,
              headers: { "content-type": "application/manifest+json" },
            });
          }
          return new Response(`SPA:${url.pathname}`, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        },
      },
    };

    const healthRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/api/health"),
      env,
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const unauthChainsRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/api/chains"),
      env,
    );
    expect(unauthChainsRes.status).toBe(401);

    const loginRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "worker-secret-password" }),
      }),
      env,
    );
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get("set-cookie");
    expect(setCookieHeader).toContain("nemtilbud_session=");
    const cookiePair = setCookieHeader!.split(";")[0]!;

    const authedChainsRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/api/chains", {
        headers: { cookie: cookiePair },
      }),
      env,
    );
    expect(authedChainsRes.status).toBe(200);
    const chainsBody = (await authedChainsRes.json()) as {
      chains: Array<{ id: string }>;
    };
    expect(chainsBody.chains).toHaveLength(5);

    const unknownApiRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/api/nonexistent", {
        headers: { cookie: cookiePair },
      }),
      env,
    );
    expect(unknownApiRes.status).toBe(404);
    expect(unknownApiRes.headers.get("content-type")).toContain(
      "application/json",
    );
    expect(await unknownApiRes.json()).toEqual({ error: "Not found" });
    expect(assetRequests).toEqual([]);

    const rootRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/"),
      env,
    );
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toBe("SPA:/");

    const spaRouteRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/indkoebsliste"),
      env,
    );
    expect(spaRouteRes.status).toBe(200);
    expect(await spaRouteRes.text()).toBe("SPA:/indkoebsliste");

    const manifestRes = await worker.fetch(
      new Request("https://nemtilbud.example.workers.dev/manifest.webmanifest"),
      env,
    );
    expect(manifestRes.status).toBe(200);
    expect(await manifestRes.json()).toEqual({ name: "NemTilbud" });
    expect(assetRequests).toEqual([
      "/",
      "/indkoebsliste",
      "/manifest.webmanifest",
    ]);
  });

  it("bundles src/server/worker.ts cleanly with esbuild for workerd without node:* or better-sqlite3 dependencies", async () => {
    const result = await esbuild.build({
      entryPoints: [path.resolve(process.cwd(), "src/server/worker.ts")],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["workerd", "browser"],
    });

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.outputFiles).toHaveLength(1);

    const bundledCode = result.outputFiles![0]!.text;
    expect(bundledCode.length).toBeGreaterThan(1000);
    expect(bundledCode).not.toContain("better-sqlite3");
    expect(bundledCode).not.toContain("@hono/node-server");
    expect(bundledCode).not.toMatch(/["']node:(fs|path|crypto|os|url|sqlite)["']/);
  });

  it("configures wrangler.jsonc with valid Worker entrypoint, SPA assets, and D1 migrations directory", () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), "wrangler.jsonc"),
      "utf8",
    );
    const config = JSON.parse(raw) as {
      name: string;
      main: string;
      assets: {
        directory: string;
        binding: string;
        not_found_handling: string;
        run_worker_first: string[];
      };
      d1_databases: Array<{
        binding: string;
        database_name: string;
        migrations_dir: string;
      }>;
    };

    expect(config.name).toBe("nemtilbud");
    expect(fs.existsSync(path.resolve(process.cwd(), config.main))).toBe(true);
    expect(config.assets).toMatchObject({
      directory: "dist/client",
      binding: "ASSETS",
      not_found_handling: "single-page-application",
    });
    expect(config.assets.run_worker_first).toContain("/api/*");
    expect(config.d1_databases[0]).toMatchObject({
      binding: "DB",
      database_name: "nemtilbud",
      migrations_dir: "migrations/d1",
    });
    expect(
      fs.existsSync(
        path.resolve(process.cwd(), config.d1_databases[0]!.migrations_dir),
      ),
    ).toBe(true);
  });
});
