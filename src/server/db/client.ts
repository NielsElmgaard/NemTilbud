import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle as drizzleSync } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleProxy } from "drizzle-orm/sqlite-proxy";
import { ITEM_TYPES } from "../matching/item-types.js";
import {
  type AppDatabase,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type DrizzleDb,
  createD1Database,
  getAffectedRows,
} from "./database.js";
import * as schema from "./schema.js";
import { INITIAL_CATEGORIES, INITIAL_CHAINS } from "./seed.js";

export {
  type AppDatabase,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type DrizzleDb,
  createD1Database,
  getAffectedRows,
};

export interface LocalAppDatabase extends AppDatabase {
  sqlite: Database.Database;
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS chains (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  external_id TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  logo_url TEXT,
  is_active_by_default INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS item_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_key TEXT NOT NULL UNIQUE,
  brand TEXT,
  category_id TEXT NOT NULL REFERENCES categories(id),
  item_type_id TEXT REFERENCES item_types(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS circulars (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL REFERENCES chains(id),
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

CREATE UNIQUE INDEX IF NOT EXISTS circulars_source_external_id_idx
  ON circulars(source, external_id);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL REFERENCES chains(id),
  circular_id TEXT NOT NULL REFERENCES circulars(id),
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
  category_id TEXT REFERENCES categories(id),
  brand TEXT,
  unit_price_min REAL,
  unit_price_max REAL,
  standard_unit TEXT,
  min_buy_quantity INTEGER NOT NULL DEFAULT 1,
  pack_size_display TEXT,
  non_member_price REAL,
  member_requirement_label TEXT,
  member_min_basket_spend REAL,
  member_price_unparsed INTEGER NOT NULL DEFAULT 0,
  listed_in_non_food_circular INTEGER NOT NULL DEFAULT 0,
  raw_quantity_json TEXT,
  variants_json TEXT,
  raw_snapshot TEXT NOT NULL,
  first_synced_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS offers_chain_circular_external_id_idx
  ON offers(chain_id, circular_id, external_id);

CREATE INDEX IF NOT EXISTS offers_validity_idx
  ON offers(valid_from, valid_to);

CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_chain_ids_json TEXT NOT NULL,
  include_non_food INTEGER NOT NULL DEFAULT 0,
  trip_plan_priority_mode TEXT NOT NULL DEFAULT 'max_coverage_then_lowest_total',
  trip_plan_max_chains INTEGER NOT NULL DEFAULT 2,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL,
  total_circulars_ingested INTEGER NOT NULL DEFAULT 0,
  total_offers_ingested INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS sync_chain_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_run_id INTEGER NOT NULL REFERENCES sync_runs(id),
  chain_id TEXT NOT NULL REFERENCES chains(id),
  status TEXT NOT NULL,
  circulars_count INTEGER NOT NULL DEFAULT 0,
  offers_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alias_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_type TEXT NOT NULL,
  match_scope TEXT NOT NULL,
  match_key TEXT NOT NULL,
  extra_match_keys_json TEXT NOT NULL DEFAULT '[]',
  source_label TEXT NOT NULL,
  source_product_id TEXT,
  target_product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  target_category_id TEXT REFERENCES categories(id),
  target_item_type_id TEXT REFERENCES item_types(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS alias_rules_scope_key_idx
  ON alias_rules(match_scope, match_key);

CREATE TABLE IF NOT EXISTS shopping_list_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  checked INTEGER NOT NULL DEFAULT 0,
  selected_offer_id TEXT REFERENCES offers(id),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS shopping_list_entries_checked_idx
  ON shopping_list_entries(checked);

CREATE INDEX IF NOT EXISTS shopping_list_entries_offer_idx
  ON shopping_list_entries(selected_offer_id);

CREATE INDEX IF NOT EXISTS shopping_list_entries_product_idx
  ON shopping_list_entries(product_id);

CREATE TABLE IF NOT EXISTS watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  target_category_id TEXT REFERENCES categories(id),
  target_item_type_id TEXT REFERENCES item_types(id),
  target_query TEXT,
  condition_type TEXT NOT NULL,
  threshold_value REAL,
  threshold_unit TEXT,
  chain_ids_json TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS watches_active_idx
  ON watches(is_active);

CREATE TABLE IF NOT EXISTS watch_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
  offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  is_seen INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT,
  matched_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_matches_watch_offer_idx
  ON watch_matches(watch_id, offer_id);

CREATE INDEX IF NOT EXISTS watch_matches_seen_idx
  ON watch_matches(is_seen);

CREATE INDEX IF NOT EXISTS watch_matches_matched_at_idx
  ON watch_matches(matched_at);
`;

interface ColumnMigration {
  name: string;
  definition: string;
}

const OFFERS_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  { name: "category_id", definition: "TEXT REFERENCES categories(id)" },
  { name: "brand", definition: "TEXT" },
  { name: "unit_price_min", definition: "REAL" },
  { name: "unit_price_max", definition: "REAL" },
  { name: "standard_unit", definition: "TEXT" },
  { name: "min_buy_quantity", definition: "INTEGER NOT NULL DEFAULT 1" },
  { name: "pack_size_display", definition: "TEXT" },
  { name: "non_member_price", definition: "REAL" },
  { name: "member_requirement_label", definition: "TEXT" },
  { name: "member_min_basket_spend", definition: "REAL" },
  {
    name: "member_price_unparsed",
    definition: "INTEGER NOT NULL DEFAULT 0",
  },
  {
    name: "listed_in_non_food_circular",
    definition: "INTEGER NOT NULL DEFAULT 0",
  },
  { name: "variants_json", definition: "TEXT" },
];

const APP_SETTINGS_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  {
    name: "trip_plan_priority_mode",
    definition: "TEXT NOT NULL DEFAULT 'max_coverage_then_lowest_total'",
  },
  {
    name: "trip_plan_max_chains",
    definition: "INTEGER NOT NULL DEFAULT 2",
  },
];

const ITEM_TYPES_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  { name: "category_id", definition: "TEXT REFERENCES categories(id)" },
];

const PRODUCTS_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  { name: "item_type_id", definition: "TEXT REFERENCES item_types(id)" },
];

const ALIAS_RULES_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  {
    name: "target_item_type_id",
    definition: "TEXT REFERENCES item_types(id)",
  },
];

const WATCHES_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  {
    name: "target_item_type_id",
    definition: "TEXT REFERENCES item_types(id)",
  },
];

const SYNC_RUNS_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  {
    name: "error_message",
    definition: "TEXT",
  },
];

const OFFER_PRODUCTS_COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  { name: "unit_price_min", definition: "REAL" },
  { name: "unit_price_max", definition: "REAL" },
  { name: "pack_size_display", definition: "TEXT" },
];

function columnNames(sqlite: Database.Database, tableName: string): Set<string> {
  const columns = sqlite
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  return new Set(columns.map((col) => col.name));
}

function ensureColumns(
  sqlite: Database.Database,
  tableName: string,
  migrations: readonly ColumnMigration[],
): void {
  const existingNames = columnNames(sqlite, tableName);

  for (const col of migrations) {
    if (!existingNames.has(col.name)) {
      sqlite.exec(
        `ALTER TABLE ${tableName} ADD COLUMN ${col.name} ${col.definition};`,
      );
    }
  }
}

/**
 * Makes `offer_products` the only Offer→Product link (ADR-0010), as the D1
 * migrations from 0004 on do: a database from before the link table gets
 * it filled from `offers.product_id`, then that column and its indexes go.
 */
function ensureOfferProductsIsOnlyLink(sqlite: Database.Database): void {
  const hasLegacyColumn = columnNames(sqlite, "offers").has("product_id");
  const tableExists = sqlite
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'offer_products'",
    )
    .get();
  if (tableExists && !hasLegacyColumn) {
    return;
  }
  // One transaction, so a crash cannot leave an unfilled table or lose links.
  sqlite.transaction(() => {
    if (!tableExists) {
      sqlite.exec(`
        CREATE TABLE offer_products (
          offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          PRIMARY KEY (offer_id, product_id)
        );
        CREATE INDEX offer_products_product_id_idx ON offer_products(product_id);
      `);
      if (hasLegacyColumn) {
        sqlite.exec(`
          INSERT INTO offer_products (offer_id, product_id)
            SELECT id, product_id FROM offers WHERE product_id IS NOT NULL;
        `);
      }
    }
    if (hasLegacyColumn) {
      sqlite.exec(`
        DROP INDEX IF EXISTS offers_product_valid_to_idx;
        DROP INDEX IF EXISTS offers_product_id_idx;
        ALTER TABLE offers DROP COLUMN product_id;
      `);
    }
  })();
}

function executeSqliteProxy(
  sqlite: Database.Database,
  sqlText: string,
  params: unknown[],
  method: "run" | "all" | "values" | "get",
): { rows: unknown[]; changes?: number; meta?: { changes: number } } {
  const stmt = sqlite.prepare(sqlText);
  if (method === "run") {
    const info = stmt.run(...params);
    return {
      rows: [],
      changes: info.changes,
      meta: { changes: info.changes },
    };
  }
  if (method === "get") {
    const row = stmt.raw(true).get(...params);
    return { rows: row as unknown[] };
  }
  const rows = stmt.raw(true).all(...params);
  return { rows };
}

export function createDatabase(dbPath: string): LocalAppDatabase {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  if (dbPath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }
  sqlite.exec(INIT_SQL);
  ensureColumns(sqlite, "offers", OFFERS_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "app_settings", APP_SETTINGS_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "sync_runs", SYNC_RUNS_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "item_types", ITEM_TYPES_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "products", PRODUCTS_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "alias_rules", ALIAS_RULES_COLUMN_MIGRATIONS);
  ensureColumns(sqlite, "watches", WATCHES_COLUMN_MIGRATIONS);
  ensureOfferProductsIsOnlyLink(sqlite);
  ensureColumns(sqlite, "offer_products", OFFER_PRODUCTS_COLUMN_MIGRATIONS);
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS offers_category_id_idx ON offers(category_id);
    CREATE INDEX IF NOT EXISTS products_item_type_id_idx ON products(item_type_id);
  `);

  const syncDb = drizzleSync(sqlite, { schema });
  const nowIso = new Date().toISOString();

  for (const chain of INITIAL_CHAINS) {
    syncDb
      .insert(schema.chains)
      .values({
        id: chain.id,
        name: chain.name,
        externalId: chain.externalId,
        color: chain.color,
        logoUrl: chain.logoUrl,
        isActiveByDefault: true,
        sortOrder: chain.sortOrder,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
  }

  for (const category of INITIAL_CATEGORIES) {
    syncDb
      .insert(schema.categories)
      .values({
        id: category.id,
        name: category.name,
        sortOrder: category.sortOrder,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
  }

  for (const itemType of ITEM_TYPES) {
    syncDb
      .insert(schema.itemTypes)
      .values({
        id: itemType.id,
        name: itemType.name,
        categoryId: itemType.categoryId,
        sortOrder: itemType.sortOrder,
        createdAt: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.itemTypes.id,
        set: {
          name: itemType.name,
          categoryId: itemType.categoryId,
          sortOrder: itemType.sortOrder,
        },
      })
      .run();
  }

  syncDb
    .insert(schema.appSettings)
    .values({
      id: 1,
      defaultChainIdsJson: JSON.stringify(INITIAL_CHAINS.map((c) => c.id)),
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: nowIso,
    })
    .onConflictDoNothing()
    .run();

  const db: DrizzleDb = drizzleProxy(
    async (sqlText, params, method) =>
      executeSqliteProxy(sqlite, sqlText, params, method),
    async (queries) => {
      const runBatch = sqlite.transaction(() =>
        queries.map((q) =>
          executeSqliteProxy(sqlite, q.sql, q.params, q.method),
        ),
      );
      return runBatch();
    },
    { schema },
  );

  return {
    db,
    sqlite,
    close() {
      sqlite.close();
    },
  };
}
