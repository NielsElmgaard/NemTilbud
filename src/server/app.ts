import { asc, desc, eq, isNotNull } from "drizzle-orm";
import { Hono } from "hono";
import {
  type ApplyTripPlanRequest,
  type AssignItemTypeRequest,
  type CreateShoppingListEntryRequest,
  type CreateWatchRequest,
  type ItemTypesResponse,
  type MergeProductsRequest,
  OFFER_SORT_MODES,
  type OfferSortMode,
  type OfferWindow,
  type OptimizeTripPlanRequest,
  type ProductSummaryDto,
  type ReassignAliasRuleRequest,
  type RestoreShoppingListSnapshotRequest,
  type StandardUnit,
  type UpdateAppSettingsRequest,
  type UpdateShoppingListEntryRequest,
  type UpdateWatchRequest,
} from "../shared/types.js";
import {
  AliasRuleNotFoundError,
  AliasRulesService,
  AliasRuleValidationError,
} from "./alias-rules/alias-rules-service.js";
import { registerPasswordAuth } from "./auth/password-auth.js";
import type { AppDatabase } from "./db/database.js";
import {
  categories,
  chains,
  itemTypes,
  offerProducts,
  offers,
  products,
} from "./db/schema.js";
import type {
  CircularDataSource,
  Clock,
} from "./ingestion/circular-data-source.js";
import {
  createConfiguredSyncService,
  type SyncTrigger,
} from "./ingestion/sync-service.js";
import type { VariantSourceOptions } from "./ingestion/offer-variant-source.js";
import type { SyncDispatcher } from "./ingestion/sync-dispatcher.js";
import { PriceHistoryService } from "./history/price-history-service.js";
import type { OfferClassifier } from "./matching/offer-classifier.js";
import { OffersService, type QueryOffersParams } from "./offers/offers-service.js";
import {
  SettingsService,
  SettingsValidationError,
} from "./settings/settings-service.js";
import {
  ShoppingListNotFoundError,
  ShoppingListService,
  ShoppingListValidationError,
  type ShoppingListWarningContext,
} from "./shopping-list/shopping-list-service.js";
import {
  TripPlanService,
  TripPlanValidationError,
} from "./trip-plan/trip-plan-service.js";
import { NextWeekWarningService } from "./warnings/next-week-warning-service.js";
import {
  WatchEventBus,
  type WatchMatchedListener,
} from "./watches/watch-events.js";
import {
  WatchNotFoundError,
  WatchService,
  WatchValidationError,
} from "./watches/watch-service.js";

function parseWarningContextQuery(
  chainIdsParam: string | undefined,
  includeNonFoodParam: string | undefined,
): ShoppingListWarningContext {
  const context: ShoppingListWarningContext = {};
  if (chainIdsParam !== undefined) {
    context.activeChainIds = chainIdsParam
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
  }
  if (includeNonFoodParam === "true") {
    context.includeNonFood = true;
  } else if (includeNonFoodParam === "false") {
    context.includeNonFood = false;
  }
  return context;
}

function parsePositiveIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

function parseOfferWindow(raw: string | undefined): OfferWindow {
  if (raw === "upcoming" || raw === "all" || raw === "current") {
    return raw;
  }
  return "current";
}

const VALID_OFFER_SORTS = new Set<string>(OFFER_SORT_MODES);

function parseOfferSort(raw: string | undefined): OfferSortMode | undefined {
  if (raw !== undefined && VALID_OFFER_SORTS.has(raw)) {
    return raw as OfferSortMode;
  }
  return undefined;
}

function parseOffersQuery(query: (name: string) => string | undefined): QueryOffersParams {
  const chainIdsParam = query("chainIds");
  const chainIds =
    chainIdsParam !== undefined
      ? chainIdsParam
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id.length > 0)
      : undefined;

  return {
    window: parseOfferWindow(query("window")),
    chainIds,
    categoryId: query("categoryId")?.trim() || undefined,
    q: query("q") ?? undefined,
    includeNonFood: query("includeNonFood") !== "false",
    goodOffersOnly: query("goodOffersOnly") === "true",
    sort: parseOfferSort(query("sort")),
  };
}

/** The variant source is an optional enrichment (ADR-0012). */
export interface CreateAppOptions extends VariantSourceOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
  clock?: Clock;
  classifier?: OfferClassifier;
  watchEventBus?: WatchEventBus;
  onWatchMatched?: WatchMatchedListener;
  appPassword?: string;
  sessionSecret?: string;
  syncDispatcher?: SyncDispatcher;
}

export function createApp(options: CreateAppOptions): Hono {
  const { db, dataSource, classifier } = options;
  const clock: Clock = options.clock ?? (() => new Date());
  const settingsService = new SettingsService({ db, clock });
  const syncService = createConfiguredSyncService({
    db,
    dataSource,
    variantSource: options.variantSource,
    noVariantSourceReason: options.noVariantSourceReason,
    clock,
    classifier,
    settingsService,
    watchEventBus: options.watchEventBus,
    onWatchMatched: options.onWatchMatched,
    syncDispatcher: options.syncDispatcher,
  });
  const nextWeekWarningService = new NextWeekWarningService({ db, clock });
  const priceHistoryService = new PriceHistoryService({ db, clock });
  const offersService = new OffersService({
    db,
    clock,
    priceHistoryService,
    nextWeekWarningService,
  });
  const aliasRulesService = new AliasRulesService({ db, clock, classifier });
  const shoppingListService = new ShoppingListService({
    db,
    clock,
    settingsService,
    nextWeekWarningService,
  });
  const watchService = new WatchService({ db, clock });
  const tripPlanService = new TripPlanService({
    db,
    clock,
    settingsService,
    shoppingListService,
  });

  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  registerPasswordAuth(app, {
    appPassword: options.appPassword,
    sessionSecret: options.sessionSecret,
    clock,
  });

  app.get("/api/settings", async (c) => {
    return c.json(await settingsService.getSettings());
  });

  app.patch("/api/settings", async (c) => {
    let body: UpdateAppSettingsRequest;
    try {
      body = (await c.req.json()) as UpdateAppSettingsRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const updated = await settingsService.updateSettings(body);
      return c.json(updated);
    } catch (error) {
      if (error instanceof SettingsValidationError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  app.get("/api/chains", async (c) => {
    const rows = await db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    return c.json({
      chains: rows.map((row) => ({
        id: row.id,
        name: row.name,
        externalId: row.externalId,
        color: row.color,
        logoUrl: row.logoUrl,
        isActiveByDefault: row.isActiveByDefault,
      })),
    });
  });

  app.get("/api/categories", async (c) => {
    const rows = await db.db
      .select()
      .from(categories)
      .orderBy(asc(categories.sortOrder))
      .all();

    return c.json({
      categories: rows.map((row) => ({
        id: row.id,
        name: row.name,
        sortOrder: row.sortOrder,
      })),
    });
  });

  app.get("/api/item-types", async (c) => {
    const rows = await db.db
      .select()
      .from(itemTypes)
      .orderBy(asc(itemTypes.sortOrder))
      .all();

    return c.json({
      itemTypes: rows.map((row) => ({
        id: row.id,
        name: row.name,
        categoryId: row.categoryId,
        sortOrder: row.sortOrder,
      })),
    } satisfies ItemTypesResponse);
  });

  app.post("/api/sync", async (c) => {
    let trigger: SyncTrigger = "manual";
    try {
      const body = (await c.req.json()) as { trigger?: SyncTrigger };
      if (
        body?.trigger === "manual" ||
        body?.trigger === "auto" ||
        body?.trigger === "cli" ||
        body?.trigger === "scheduled"
      ) {
        trigger = body.trigger;
      }
    } catch {
      // Optional JSON body
    }

    if (options.syncDispatcher) {
      const dispatched = await syncService.dispatchCloudSync(
        trigger,
        options.syncDispatcher,
      );
      if (dispatched.httpStatus === 502) {
        return c.json(
          { error: dispatched.error, syncRunId: dispatched.syncRunId },
          502,
        );
      }
      return c.json(dispatched.body, 202);
    }

    const result = await syncService.runSync(trigger);
    return c.json(result);
  });

  app.get("/api/sync/status", async (c) => {
    return c.json(await syncService.getSyncStatus());
  });

  app.get("/api/offers", async (c) => {
    const result = await offersService.queryOffers(
      parseOffersQuery((name) => c.req.query(name)),
    );

    return c.json(result);
  });

  app.get("/api/products", async (c) => {
    const productRows = await db.db
      .select({
        id: products.id,
        name: products.name,
        brand: products.brand,
        categoryId: products.categoryId,
        categoryName: categories.name,
        itemTypeId: products.itemTypeId,
        itemTypeName: itemTypes.name,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(itemTypes, eq(products.itemTypeId, itemTypes.id))
      .orderBy(asc(products.name))
      .all();

    const offerUnitRows =
      productRows.length > 0
        ? await db.db
            .select({
              productId: offerProducts.productId,
              standardUnit: offers.standardUnit,
            })
            .from(offerProducts)
            .innerJoin(offers, eq(offerProducts.offerId, offers.id))
            .where(isNotNull(offers.standardUnit))
            .orderBy(desc(offers.validTo), desc(offers.id))
            .all()
        : [];

    const latestUnitByProductId = new Map<string, StandardUnit>();
    for (const row of offerUnitRows) {
      if (
        row.productId &&
        row.standardUnit &&
        !latestUnitByProductId.has(row.productId)
      ) {
        latestUnitByProductId.set(
          row.productId,
          row.standardUnit as StandardUnit,
        );
      }
    }

    const result: ProductSummaryDto[] = productRows.map((row) => ({
      id: row.id,
      name: row.name,
      brand: row.brand,
      categoryId: row.categoryId,
      categoryName: row.categoryName ?? row.categoryId,
      standardUnit: latestUnitByProductId.get(row.id) ?? null,
      itemTypeId: row.itemTypeId,
      itemTypeName: row.itemTypeName,
    }));

    return c.json({ products: result });
  });

  app.get("/api/products/:id/history", async (c) => {
    const productId = c.req.param("id");
    const history = await priceHistoryService.getProductHistory(productId);
    if (!history) {
      return c.json({ error: "Produkt ikke fundet" }, 404);
    }
    return c.json(history);
  });

  app.get("/api/alias-rules", async (c) => {
    return c.json({ rules: await aliasRulesService.listRules() });
  });

  app.post("/api/alias-rules/merge-products", async (c) => {
    let body: MergeProductsRequest;
    try {
      body = (await c.req.json()) as MergeProductsRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const result = await aliasRulesService.mergeProducts(body);
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof AliasRuleValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AliasRuleNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/alias-rules/reassign", async (c) => {
    let body: ReassignAliasRuleRequest;
    try {
      body = (await c.req.json()) as ReassignAliasRuleRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const result = await aliasRulesService.reassign(body);
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof AliasRuleValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AliasRuleNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/alias-rules/item-type", async (c) => {
    let body: AssignItemTypeRequest;
    try {
      body = (await c.req.json()) as AssignItemTypeRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const result = await aliasRulesService.assignItemType(body);
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof AliasRuleValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AliasRuleNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/alias-rules/:id", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt regel-id." }, 400);
    }

    try {
      const result = await aliasRulesService.deleteRule(id);
      return c.json(result);
    } catch (error) {
      if (error instanceof AliasRuleValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AliasRuleNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.get("/api/shopping-list", async (c) => {
    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );
    return c.json(await shoppingListService.listEntries(context));
  });

  app.post("/api/shopping-list", async (c) => {
    let body: CreateShoppingListEntryRequest;
    try {
      body = (await c.req.json()) as CreateShoppingListEntryRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );

    try {
      const { entry, created } = await shoppingListService.createEntry(
        body,
        context,
      );
      return c.json(entry, created ? 201 : 200);
    } catch (error) {
      if (error instanceof ShoppingListValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/shopping-list/apply-trip-plan", async (c) => {
    let body: ApplyTripPlanRequest;
    try {
      body = (await c.req.json()) as ApplyTripPlanRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );

    try {
      return c.json(await shoppingListService.applyTripPlan(body, context));
    } catch (error) {
      if (error instanceof ShoppingListValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/shopping-list/restore-snapshot", async (c) => {
    let body: RestoreShoppingListSnapshotRequest;
    try {
      body = (await c.req.json()) as RestoreShoppingListSnapshotRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );

    try {
      return c.json(await shoppingListService.restoreSnapshot(body, context));
    } catch (error) {
      if (error instanceof ShoppingListValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.patch("/api/shopping-list/:id", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    let body: UpdateShoppingListEntryRequest;
    try {
      body = (await c.req.json()) as UpdateShoppingListEntryRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );

    try {
      const updated = await shoppingListService.updateEntry(id, body, context);
      return c.json(updated);
    } catch (error) {
      if (error instanceof ShoppingListValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/shopping-list/:id", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    try {
      await shoppingListService.deleteEntry(id);
      return c.json({ deleted: true, id });
    } catch (error) {
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/shopping-list", async (c) => {
    const scope = c.req.query("scope");
    if (scope !== "checked" && scope !== "all") {
      return c.json(
        { error: "scope skal være 'checked' eller 'all'" },
        400,
      );
    }

    const result = await shoppingListService.clearEntries(scope);
    return c.json(result);
  });

  app.get("/api/watches", async (c) => {
    return c.json(await watchService.listWatches());
  });

  app.post("/api/watches", async (c) => {
    let body: CreateWatchRequest;
    try {
      body = (await c.req.json()) as CreateWatchRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const created = await watchService.createWatch(body);
      return c.json(created, 201);
    } catch (error) {
      if (error instanceof WatchValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof WatchNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.patch("/api/watches/:id", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    let body: UpdateWatchRequest;
    try {
      body = (await c.req.json()) as UpdateWatchRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const updated = await watchService.updateWatch(id, body);
      return c.json(updated);
    } catch (error) {
      if (error instanceof WatchValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof WatchNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/watches/:id", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    try {
      return c.json(await watchService.deleteWatch(id));
    } catch (error) {
      if (error instanceof WatchNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.get("/api/watch-matches", async (c) => {
    const unreadOnlyParam = c.req.query("unreadOnly");
    const watchIdParam = c.req.query("watchId");
    let watchId: number | undefined;
    if (watchIdParam !== undefined && watchIdParam !== "") {
      const parsed = parsePositiveIntId(watchIdParam);
      if (parsed === null) {
        return c.json({ error: "Ugyldigt watchId" }, 400);
      }
      watchId = parsed;
    }

    return c.json(
      await watchService.listWatchMatches({
        unreadOnly: unreadOnlyParam === "true",
        watchId,
      }),
    );
  });

  app.post("/api/watch-matches/mark-all-seen", async (c) => {
    return c.json(await watchService.markAllWatchMatchesSeen());
  });

  app.patch("/api/watch-matches/:id/seen", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    let seen = true;
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      try {
        const parsed = JSON.parse(rawBody) as { seen?: unknown };
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return c.json({ error: "Ugyldigt JSON-format" }, 400);
        }
        if ("seen" in parsed) {
          if (typeof parsed.seen !== "boolean") {
            return c.json({ error: "seen skal være en boolean" }, 400);
          }
          seen = parsed.seen;
        }
      } catch {
        return c.json({ error: "Ugyldigt JSON-format" }, 400);
      }
    }

    try {
      const updated = await watchService.markWatchMatchSeen(id, seen);
      return c.json(updated);
    } catch (error) {
      if (error instanceof WatchValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof WatchNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/watch-matches/:id/to-shopping-list", async (c) => {
    const id = parsePositiveIntId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    const match = await watchService.getWatchMatchById(id);
    if (!match) {
      return c.json({ error: `Fund ikke fundet: ${id}` }, 404);
    }

    let quantity: number | undefined;
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      try {
        const parsed = JSON.parse(rawBody) as { quantity?: number };
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return c.json({ error: "Ugyldigt JSON-format" }, 400);
        }
        quantity = parsed.quantity;
      } catch {
        return c.json({ error: "Ugyldigt JSON-format" }, 400);
      }
    }

    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );

    try {
      const { entry, created } = await shoppingListService.addOfferEntry(
        {
          selectedOfferId: match.offerId,
          quantity,
        },
        context,
      );
      return c.json({ entry, created, match }, created ? 201 : 200);
    } catch (error) {
      if (error instanceof ShoppingListValidationError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post("/api/trip-plan/optimize", async (c) => {
    let body: OptimizeTripPlanRequest = {};
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText) as OptimizeTripPlanRequest;
      } catch {
        return c.json({ error: "Ugyldigt JSON-format" }, 400);
      }
    }

    try {
      const result = await tripPlanService.optimize(body);
      return c.json(result);
    } catch (error) {
      if (error instanceof TripPlanValidationError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });
  app.all("/api", (c) => c.json({ error: "Not found" }, 404));
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  return app;
}
