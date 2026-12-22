import {
  index,
  integer,
  primaryKey,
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

/** Item Types (ADR-0011): a grouping above Product; each belongs to one Category. */
export const itemTypes = sqliteTable("item_types", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedKey: text("normalized_key").notNull().unique(),
  brand: text("brand"),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id),
  itemTypeId: text("item_type_id").references(() => itemTypes.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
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
    categoryId: text("category_id").references(() => categories.id),
    brand: text("brand"),
    unitPriceMin: real("unit_price_min"),
    unitPriceMax: real("unit_price_max"),
    standardUnit: text("standard_unit"),
    minBuyQuantity: integer("min_buy_quantity").notNull().default(1),
    packSizeDisplay: text("pack_size_display"),
    nonMemberPrice: real("non_member_price"),
    memberRequirementLabel: text("member_requirement_label"),
    memberMinBasketSpend: real("member_min_basket_spend"),
    memberPriceUnparsed: integer("member_price_unparsed", { mode: "boolean" })
      .notNull()
      .default(false),
    listedInNonFoodCircular: integer("listed_in_non_food_circular", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    rawQuantityJson: text("raw_quantity_json"),
    /** The variants read from the app API (ADR-0012); null means never read. */
    variantsJson: text("variants_json"),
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

/**
 * Links an Offer to its Products (ADR-0010): an Alternative Offer to one per
 * alternative. It is the only Offer→Product link.
 */
export const offerProducts = sqliteTable(
  "offer_products",
  {
    offerId: text("offer_id")
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /**
     * The Product's own Unit Price in the Offer's standard unit, and its pack
     * size (ADR-0012), or all null: then the Offer's apply. Read them through
     * `productUnitPrice`.
     */
    unitPriceMin: real("unit_price_min"),
    unitPriceMax: real("unit_price_max"),
    packSizeDisplay: text("pack_size_display"),
  },
  (table) => [
    primaryKey({ columns: [table.offerId, table.productId] }),
    index("offer_products_product_id_idx").on(table.productId),
  ],
);

export const appSettings = sqliteTable("app_settings", {
  id: integer("id").primaryKey(),
  defaultChainIdsJson: text("default_chain_ids_json").notNull(),
  includeNonFood: integer("include_non_food", { mode: "boolean" })
    .notNull()
    .default(false),
  tripPlanPriorityMode: text("trip_plan_priority_mode")
    .notNull()
    .default("max_coverage_then_lowest_total"),
  tripPlanMaxChains: integer("trip_plan_max_chains").notNull().default(2),
  updatedAt: text("updated_at").notNull(),
});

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
  errorMessage: text("error_message"),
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

export const aliasRules = sqliteTable(
  "alias_rules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ruleType: text("rule_type").notNull(),
    matchScope: text("match_scope").notNull(),
    matchKey: text("match_key").notNull(),
    extraMatchKeysJson: text("extra_match_keys_json").notNull().default("[]"),
    sourceLabel: text("source_label").notNull(),
    sourceProductId: text("source_product_id"),
    targetProductId: text("target_product_id").references(() => products.id, {
      onDelete: "cascade",
    }),
    targetCategoryId: text("target_category_id").references(
      () => categories.id,
    ),
    targetItemTypeId: text("target_item_type_id").references(
      () => itemTypes.id,
    ),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("alias_rules_scope_key_idx").on(
      table.matchScope,
      table.matchKey,
    ),
  ],
);

export const shoppingListEntries = sqliteTable("shopping_list_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  label: text("label").notNull(),
  quantity: integer("quantity").notNull().default(1),
  checked: integer("checked", { mode: "boolean" }).notNull().default(false),
  selectedOfferId: text("selected_offer_id").references(() => offers.id),
  productId: text("product_id").references(() => products.id, {
    onDelete: "set null",
  }),
  categoryId: text("category_id").references(() => categories.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const watches = sqliteTable("watches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  targetType: text("target_type").notNull(),
  targetProductId: text("target_product_id").references(() => products.id, {
    onDelete: "set null",
  }),
  targetCategoryId: text("target_category_id").references(() => categories.id),
  targetItemTypeId: text("target_item_type_id").references(() => itemTypes.id),
  targetQuery: text("target_query"),
  conditionType: text("condition_type").notNull(),
  thresholdValue: real("threshold_value"),
  thresholdUnit: text("threshold_unit"),
  chainIdsJson: text("chain_ids_json"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const watchMatches = sqliteTable(
  "watch_matches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    watchId: integer("watch_id")
      .notNull()
      .references(() => watches.id, { onDelete: "cascade" }),
    offerId: text("offer_id")
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    isSeen: integer("is_seen", { mode: "boolean" }).notNull().default(false),
    seenAt: text("seen_at"),
    matchedAt: text("matched_at").notNull(),
  },
  (table) => [
    uniqueIndex("watch_matches_watch_offer_idx").on(
      table.watchId,
      table.offerId,
    ),
  ],
);
