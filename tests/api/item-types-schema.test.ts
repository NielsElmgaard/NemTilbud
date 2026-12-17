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
      d1.prepare("SELECT id, name, sort_order FROM item_types ORDER BY sort_order").all(),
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
        .prepare("SELECT id, name, sort_order FROM item_types ORDER BY sort_order")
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
