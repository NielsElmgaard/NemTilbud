import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  D1_EXPORT_TABLE_ORDER,
  exportSqliteToD1Sql,
  parseExportD1Args,
  runCliExportD1,
} from "../../src/server/cli/export-d1.js";
import { createDatabase, type LocalAppDatabase } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";

const FORBIDDEN_D1_STATEMENT =
  /^\s*(PRAGMA|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

function splitSqlStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sqlText.length; i += 1) {
    const ch = sqlText[i]!;
    const next = sqlText[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === "\n") {
        inLineComment = false;
      }
      continue;
    }

    if (!inSingleQuote && ch === "-" && next === "-") {
      inLineComment = true;
      current += ch;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ";") {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
      current = "";
      continue;
    }

    current += ch;
  }

  const trailing = current.trim();
  if (trailing.length > 0) {
    statements.push(trailing);
  }

  return statements;
}

function executeAsStrictD1(target: Database.Database, sqlText: string): void {
  const statements = splitSqlStatements(sqlText);
  for (const stmt of statements) {
    const withoutComments = stmt.replace(/^\s*--[^\n]*(\n|$)/gm, "").trim();
    if (withoutComments.length === 0) {
      continue;
    }
    if (FORBIDDEN_D1_STATEMENT.test(withoutComments)) {
      throw new Error(`D1 rejected forbidden SQL statement: ${withoutComments}`);
    }
    if (/\bsqlite_sequence\b/i.test(withoutComments)) {
      throw new Error(`D1 rejected sqlite_sequence access: ${withoutComments}`);
    }
    target.prepare(withoutComments).run();
  }
}

describe("D1 SQL migration export", () => {
  const dbsToClose: Array<{ close(): void }> = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (dbsToClose.length > 0) {
      dbsToClose.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("exports seeded reference data and imports cleanly into a seeded D1 database without forbidden statements", () => {
    const source: LocalAppDatabase = createDatabase(":memory:");
    dbsToClose.push(source);

    const exportedSql = exportSqliteToD1Sql(source.sqlite);

    expect(exportedSql).not.toMatch(/\b(PRAGMA|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|sqlite_sequence)\b/i);

    const migrationSql = readAllD1MigrationsSql();

    const target = new Database(":memory:");
    dbsToClose.push(target);
    target.pragma("foreign_keys = ON");

    executeAsStrictD1(target, migrationSql);
    executeAsStrictD1(target, exportedSql);

    const sourceChains = source.sqlite
      .prepare("SELECT * FROM chains ORDER BY id")
      .all();
    const targetChains = target
      .prepare("SELECT * FROM chains ORDER BY id")
      .all();
    expect(targetChains).toEqual(sourceChains);

    const sourceCategories = source.sqlite
      .prepare("SELECT * FROM categories ORDER BY id")
      .all();
    const targetCategories = target
      .prepare("SELECT * FROM categories ORDER BY id")
      .all();
    expect(targetCategories).toEqual(sourceCategories);

    const sourceSettings = source.sqlite
      .prepare("SELECT * FROM app_settings ORDER BY id")
      .all();
    const targetSettings = target
      .prepare("SELECT * FROM app_settings ORDER BY id")
      .all();
    expect(targetSettings).toEqual(sourceSettings);
  });

  it("roundtrips all 13 domain tables with Danish UTF-8, quotes, multiline text, nulls, JSON, and foreign keys", async () => {
    const source: LocalAppDatabase = createDatabase(":memory:");
    dbsToClose.push(source);

    await source.db
      .update(schema.appSettings)
      .set({
        defaultChainIdsJson: JSON.stringify(["rema-1000", "netto"]),
        includeNonFood: true,
        tripPlanPriorityMode: "lowest_total_price",
        tripPlanMaxChains: 3,
        updatedAt: "2026-03-01T10:00:00.000Z",
      });

    await source.db.insert(schema.products).values({
      id: "prod-lurpak-smoer",
      name: "Lurpak Smør 'Økologisk' ÆØÅ",
      normalizedKey: "lurpak-smoer-oekologisk",
      brand: "Lurpak",
      categoryId: "smoer-og-blandingsprodukter",
      createdAt: "2026-03-01T08:00:00.000Z",
      updatedAt: "2026-03-01T08:00:00.000Z",
    });

    await source.db.insert(schema.circulars).values({
      id: "circ-rema-1",
      chainId: "rema-1000",
      source: "tjek",
      externalId: "ext-circ-1",
      label: "Ugens tilbudsavis – Uge 10",
      validFrom: "2026-03-01T00:00:00.000Z",
      validTo: "2026-03-07T23:59:59.000Z",
      publishedAt: "2026-02-28T12:00:00.000Z",
      isNonFood: false,
      offerCount: 1,
      rawSnapshot: JSON.stringify({
        heading: "Tilbud i 'REMA 1000'\nEkstra linje æøåÆØÅ",
        tags: ["mejeri", "smør"],
      }),
      firstSyncedAt: "2026-03-01T08:00:00.000Z",
      lastSyncedAt: "2026-03-01T08:00:00.000Z",
    });

    await source.db.insert(schema.offers).values({
      id: "offer-rema-lurpak",
      chainId: "rema-1000",
      circularId: "circ-rema-1",
      source: "tjek",
      externalId: "ext-offer-1",
      title: "Lurpak Smør; 'Gammeldags' ÆØÅ",
      description: "250 g bakke.\n-- Ikke bare almindeligt smør\r\nKun hos REMA 1000's butikker.",
      totalPrice: 14.95,
      prePrice: 28.95,
      currency: "DKK",
      imageUrl: "https://example.com/lurpak.jpg",
      validFrom: "2026-03-01T00:00:00.000Z",
      validTo: "2026-03-07T23:59:59.000Z",
      publishedAt: null,
      circularPage: 2,
      isNonFood: false,
      categoryId: "smoer-og-blandingsprodukter",
      brand: "Lurpak",
      unitPriceMin: 59.8,
      unitPriceMax: 59.8,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "250 g",
      rawQuantityJson: JSON.stringify({ size: 250, unit: "g" }),
      rawSnapshot: JSON.stringify({ title: "Lurpak Smør", note: "It's fresh!" }),
      firstSyncedAt: "2026-03-01T08:00:00.000Z",
      lastSyncedAt: "2026-03-01T08:00:00.000Z",
    });

    await source.db.insert(schema.offerProducts).values({
      offerId: "offer-rema-lurpak",
      productId: "prod-lurpak-smoer",
    });

    await source.db.insert(schema.syncRuns).values({
      id: 17,
      startedAt: "2026-03-01T08:00:00.000Z",
      finishedAt: "2026-03-01T08:01:00.000Z",
      status: "partial",
      trigger: "manual",
      totalCircularsIngested: 1,
      totalOffersIngested: 1,
    });

    await source.db.insert(schema.syncChainResults).values({
      id: 23,
      syncRunId: 17,
      chainId: "rema-1000",
      status: "success",
      circularsCount: 1,
      offersCount: 1,
      errorMessage: null,
      syncedAt: "2026-03-01T08:01:00.000Z",
    });

    await source.db.insert(schema.aliasRules).values({
      id: 9,
      ruleType: "title_to_product",
      matchScope: "title",
      matchKey: "lurpak gammeldags",
      extraMatchKeysJson: JSON.stringify(["lurpak økologisk"]),
      sourceLabel: "Lurpak 'Gammeldags' ÆØÅ",
      sourceProductId: null,
      targetProductId: "prod-lurpak-smoer",
      targetCategoryId: "smoer-og-blandingsprodukter",
      createdAt: "2026-03-01T08:02:00.000Z",
      updatedAt: "2026-03-01T08:02:00.000Z",
    });

    await source.db.insert(schema.shoppingListEntries).values([
      {
        id: 11,
        kind: "offer",
        label: "Lurpak Smør",
        quantity: 2,
        checked: false,
        selectedOfferId: "offer-rema-lurpak",
        productId: "prod-lurpak-smoer",
        categoryId: "smoer-og-blandingsprodukter",
        createdAt: "2026-03-01T08:03:00.000Z",
        updatedAt: "2026-03-01T08:03:00.000Z",
      },
      {
        id: 12,
        kind: "free_text",
        label: "Økologiske æg & mælk\nFra bageren 'ved siden af'",
        quantity: 1,
        checked: true,
        selectedOfferId: null,
        productId: null,
        categoryId: null,
        createdAt: "2026-03-01T08:04:00.000Z",
        updatedAt: "2026-03-01T08:04:00.000Z",
      },
    ]);

    await source.db.insert(schema.watches).values({
      id: 42,
      name: "Billig Lurpak ÆØÅ",
      targetType: "product",
      targetProductId: "prod-lurpak-smoer",
      targetCategoryId: "smoer-og-blandingsprodukter",
      targetQuery: null,
      conditionType: "max_unit_price",
      thresholdValue: 65.5,
      thresholdUnit: "kg",
      chainIdsJson: JSON.stringify(["rema-1000", "netto"]),
      isActive: true,
      createdAt: "2026-03-01T08:05:00.000Z",
      updatedAt: "2026-03-01T08:05:00.000Z",
    });

    await source.db.insert(schema.watchMatches).values({
      id: 105,
      watchId: 42,
      offerId: "offer-rema-lurpak",
      isSeen: false,
      seenAt: null,
      matchedAt: "2026-03-01T08:06:00.000Z",
    });

    const exportedSql = exportSqliteToD1Sql(source.sqlite);
    expect(exportedSql).not.toMatch(
      /\b(PRAGMA|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|sqlite_sequence)\b/i,
    );

    const migrationSql = readAllD1MigrationsSql();

    const target = new Database(":memory:");
    dbsToClose.push(target);
    target.pragma("foreign_keys = ON");

    executeAsStrictD1(target, migrationSql);
    // Execute twice to verify idempotency against an already-populated D1 database
    executeAsStrictD1(target, exportedSql);
    executeAsStrictD1(target, exportedSql);

    for (const tableName of D1_EXPORT_TABLE_ORDER) {
      const sourceRows = source.sqlite
        .prepare(`SELECT * FROM "${tableName}" ORDER BY rowid ASC`)
        .all();
      // The local schema's columns: D1 may still hold a column the local
      // schema has dropped (offers.product_id until it is dropped, #109).
      const columns = (
        source.sqlite.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{
          name: string;
        }>
      )
        .map((col) => `"${col.name}"`)
        .join(", ");
      const targetRows = target
        .prepare(`SELECT ${columns} FROM "${tableName}" ORDER BY rowid ASC`)
        .all();
      expect(targetRows).toEqual(sourceRows);
      expect(targetRows.length).toBeGreaterThan(0);
    }

    // Verify foreign-key integrity check passes cleanly
    expect(target.pragma("foreign_key_check")).toEqual([]);

    // Verify AUTOINCREMENT sequence advances past migrated IDs without touching sqlite_sequence
    const insertedWatch = target
      .prepare(
        `INSERT INTO watches (name, target_type, condition_type, created_at, updated_at)
         VALUES ('Ny overvågning', 'query', 'any', '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:00.000Z')`,
      )
      .run();
    expect(Number(insertedWatch.lastInsertRowid)).toBeGreaterThan(42);
  });

  it("exports a file-backed SQLite database to an output SQL file via CLI helper and rejects missing source DB", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-export-d1-"));
    tempDirs.push(tmpDir);

    const dbPath = path.join(tmpDir, "source.db");
    const outPath = path.join(tmpDir, "nested", "dump.sql");

    const fileDb = createDatabase(dbPath);
    await fileDb.db.insert(schema.products).values({
      id: "prod-kaffe",
      name: "Merrild Kaffe",
      normalizedKey: "merrild-kaffe",
      brand: "Merrild",
      categoryId: "kaffe-og-te",
      createdAt: "2026-03-01T08:00:00.000Z",
      updatedAt: "2026-03-01T08:00:00.000Z",
    });
    fileDb.close();

    const parsed = parseExportD1Args([
      "--db",
      dbPath,
      `--out=${outPath}`,
    ]);
    expect(parsed).toEqual({ databasePath: dbPath, outPath });

    const sqlOutput = runCliExportD1({
      databasePath: parsed.databasePath,
      outPath: parsed.outPath,
      silent: true,
    });

    expect(fs.existsSync(outPath)).toBe(true);
    expect(fs.readFileSync(outPath, "utf8")).toBe(sqlOutput);
    expect(sqlOutput).toContain("prod-kaffe");

    const missingDbPath = path.join(tmpDir, "missing.db");
    expect(() =>
      runCliExportD1({ databasePath: missingDbPath, silent: true }),
    ).toThrow(/not found/i);
    expect(fs.existsSync(missingDbPath)).toBe(false);
  });
});
