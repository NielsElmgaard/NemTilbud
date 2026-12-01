import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";
import { INITIAL_CATEGORIES, INITIAL_CHAINS } from "./seed.js";

export type DrizzleDb = BetterSQLite3Database<typeof schema>;

export interface AppDatabase {
  db: DrizzleDb;
  sqlite: Database.Database;
  close(): void;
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
  raw_quantity_json TEXT,
  raw_snapshot TEXT NOT NULL,
  first_synced_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS offers_chain_circular_external_id_idx
  ON offers(chain_id, circular_id, external_id);

CREATE INDEX IF NOT EXISTS offers_validity_idx
  ON offers(valid_from, valid_to);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL,
  total_circulars_ingested INTEGER NOT NULL DEFAULT 0,
  total_offers_ingested INTEGER NOT NULL DEFAULT 0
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
`;

export function createDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  if (dbPath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }
  sqlite.exec(INIT_SQL);

  const db = drizzle(sqlite, { schema });
  const nowIso = new Date().toISOString();

  for (const chain of INITIAL_CHAINS) {
    db.insert(schema.chains)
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
    db.insert(schema.categories)
      .values({
        id: category.id,
        name: category.name,
        sortOrder: category.sortOrder,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
  }

  return {
    db,
    sqlite,
    close() {
      sqlite.close();
    },
  };
}
