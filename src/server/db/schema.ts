import {
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const chains = sqliteTable("chains", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  externalId: text("external_id").notNull().unique(),
  color: text("color").notNull(),
  logoUrl: text("logo_url"),
  isActiveByDefault: integer("is_active_by_default", { mode: "boolean" })
    .notNull()
    .default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const circulars = sqliteTable(
  "circulars",
  {
    id: text("id").primaryKey(),
    chainId: text("chain_id")
      .notNull()
      .references(() => chains.id),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    label: text("label").notNull(),
    validFrom: text("valid_from").notNull(),
    validTo: text("valid_to").notNull(),
    publishedAt: text("published_at"),
    isNonFood: integer("is_non_food", { mode: "boolean" })
      .notNull()
      .default(false),
    offerCount: integer("offer_count").notNull().default(0),
    rawSnapshot: text("raw_snapshot").notNull(),
    firstSyncedAt: text("first_synced_at").notNull(),
    lastSyncedAt: text("last_synced_at").notNull(),
  },
  (table) => [
    uniqueIndex("circulars_source_external_id_idx").on(
      table.source,
      table.externalId,
    ),
  ],
);

export const offers = sqliteTable(
  "offers",
  {
    id: text("id").primaryKey(),
    chainId: text("chain_id")
      .notNull()
      .references(() => chains.id),
    circularId: text("circular_id")
      .notNull()
      .references(() => circulars.id),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    totalPrice: real("total_price").notNull(),
    prePrice: real("pre_price"),
    currency: text("currency").notNull().default("DKK"),
    imageUrl: text("image_url"),
    validFrom: text("valid_from").notNull(),
    validTo: text("valid_to").notNull(),
    publishedAt: text("published_at"),
    circularPage: integer("circular_page"),
    isNonFood: integer("is_non_food", { mode: "boolean" })
      .notNull()
      .default(false),
    rawQuantityJson: text("raw_quantity_json"),
    rawSnapshot: text("raw_snapshot").notNull(),
    firstSyncedAt: text("first_synced_at").notNull(),
    lastSyncedAt: text("last_synced_at").notNull(),
  },
  (table) => [
    uniqueIndex("offers_chain_circular_external_id_idx").on(
      table.chainId,
      table.circularId,
      table.externalId,
    ),
  ],
);

export const syncRuns = sqliteTable("sync_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status").notNull(),
  trigger: text("trigger").notNull(),
  totalCircularsIngested: integer("total_circulars_ingested")
    .notNull()
    .default(0),
  totalOffersIngested: integer("total_offers_ingested").notNull().default(0),
});

export const syncChainResults = sqliteTable("sync_chain_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  syncRunId: integer("sync_run_id")
    .notNull()
    .references(() => syncRuns.id),
  chainId: text("chain_id")
    .notNull()
    .references(() => chains.id),
  status: text("status").notNull(),
  circularsCount: integer("circulars_count").notNull().default(0),
  offersCount: integer("offers_count").notNull().default(0),
  errorMessage: text("error_message"),
  syncedAt: text("synced_at").notNull(),
});
