import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type LocalAppDatabase } from "../../src/server/db/client.js";
import { ITEM_TYPES } from "../../src/server/matching/item-types.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";

const expectedItemTypes = ITEM_TYPES.map((t) => ({
  id: t.id,
  name: t.name,
  category_id: t.categoryId,
  sort_order: t.sortOrder,
}));

describe("Item Type storage (ADR-0011, #125)", () => {
  const toClose: Array<{ close(): void }> = [];
  afterEach(() => {
    while (toClose.length > 0) {
      toClose.pop()!.close();
    }
  });

  it("the D1 migrations seed the Item Type list and give Products and Alias Rules a nullable Item Type", () => {
    const d1 = new Database(":memory:");
    toClose.push(d1);
    d1.exec(readAllD1MigrationsSql());

    expect(
      d1.prepare("SELECT id, name, category_id, sort_order FROM item_types ORDER BY sort_order").all(),
    ).toEqual(expectedItemTypes);
    const productColumns = d1.prepare("PRAGMA table_info(products)").all() as Array<{
      name: string;
      notnull: number;
    }>;
    expect(productColumns.find((c) => c.name === "item_type_id")?.notnull).toBe(0);
    const ruleColumns = d1.prepare("PRAGMA table_info(alias_rules)").all() as Array<{
      name: string;
    }>;
    expect(ruleColumns.map((c) => c.name)).toContain("target_item_type_id");
  });

  it("a local database seeds the same Item Type list", () => {
    const local: LocalAppDatabase = createDatabase(":memory:");
    toClose.push(local);

    expect(
      local.sqlite
        .prepare("SELECT id, name, category_id, sort_order FROM item_types ORDER BY sort_order")
        .all(),
    ).toEqual(expectedItemTypes);
  });

  it("each Item Type's Category is a seeded Category", () => {
    const d1 = new Database(":memory:");
    toClose.push(d1);
    d1.exec(readAllD1MigrationsSql());

    expect(
      d1
        .prepare(
          "SELECT i.id FROM item_types i LEFT JOIN categories c ON c.id = i.category_id WHERE c.id IS NULL",
        )
        .all(),
    ).toEqual([]);
    expect(
      d1.prepare("SELECT category_id FROM item_types WHERE id = 'roedkaal-paa-glas'").get(),
    ).toEqual({ category_id: "kolonial-og-konserves" });
  });

  it("a local database whose Item Types have no Category gets each one's Category", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-item-types-"));
    const dbPath = path.join(dir, "branch.sqlite");
    const branch = new Database(dbPath);
    branch.exec(readAllD1MigrationsSql((name) => name < "0007"));
    branch.exec(
      "CREATE TABLE item_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);" +
        "INSERT INTO item_types VALUES ('roedkaal', 'Rødkål', 27, '2026-12-17T00:00:00.000Z');",
    );
    branch.close();
    const local = createDatabase(dbPath);
    toClose.push({ close: () => fs.rmSync(dir, { recursive: true, force: true }) }, local);

    expect(
      local.sqlite
        .prepare("SELECT id, name, category_id, sort_order FROM item_types ORDER BY sort_order")
        .all(),
    ).toEqual(expectedItemTypes);
  });

  it("a local database from before Item Types gains the columns", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-item-types-"));
    const dbPath = path.join(dir, "legacy.sqlite");
    const legacy = new Database(dbPath);
    legacy.exec(readAllD1MigrationsSql((name) => name < "0007"));
    legacy.close();
    const local = createDatabase(dbPath);
    toClose.push({ close: () => fs.rmSync(dir, { recursive: true, force: true }) }, local);

    const columns = local.sqlite.prepare("PRAGMA table_info(products)").all() as Array<{
      name: string;
    }>;
    expect(columns.map((c) => c.name)).toContain("item_type_id");
  });
});
