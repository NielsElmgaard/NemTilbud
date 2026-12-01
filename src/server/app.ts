import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { asc } from "drizzle-orm";
import { Hono } from "hono";
import type {
  CreateShoppingListEntryRequest,
  UpdateAppSettingsRequest,
  UpdateShoppingListEntryRequest,
} from "../shared/types.js";
import type { AppDatabase } from "./db/client.js";
import { categories, chains } from "./db/schema.js";
import type {
  CircularDataSource,
  Clock,
} from "./ingestion/circular-data-source.js";
import { SyncService, type SyncTrigger } from "./ingestion/sync-service.js";
import type { OfferClassifier } from "./matching/offer-classifier.js";
import { OffersService } from "./offers/offers-service.js";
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
import { NextWeekWarningService } from "./warnings/next-week-warning-service.js";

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

function parseEntryId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

export interface CreateAppOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
  clock?: Clock;
  classifier?: OfferClassifier;
  staticDir?: string;
}

export function createApp(options: CreateAppOptions): Hono {
  const { db, dataSource, classifier } = options;
  const clock: Clock = options.clock ?? (() => new Date());
  const syncService = new SyncService({ db, dataSource, clock, classifier });
  const settingsService = new SettingsService({ db, clock });
  const nextWeekWarningService = new NextWeekWarningService({ db, clock });
  const offersService = new OffersService({
    db,
    clock,
    nextWeekWarningService,
  });
  const shoppingListService = new ShoppingListService({
    db,
    clock,
    settingsService,
    nextWeekWarningService,
  });

  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/settings", (c) => {
    return c.json(settingsService.getSettings());
  });

  app.patch("/api/settings", async (c) => {
    let body: UpdateAppSettingsRequest;
    try {
      body = (await c.req.json()) as UpdateAppSettingsRequest;
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    try {
      const updated = settingsService.updateSettings(body);
      return c.json(updated);
    } catch (error) {
      if (error instanceof SettingsValidationError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  app.get("/api/chains", (c) => {
    const rows = db.db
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

  app.get("/api/categories", (c) => {
    const rows = db.db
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

  app.post("/api/sync", async (c) => {
    let trigger: SyncTrigger = "manual";
    try {
      const body = (await c.req.json()) as { trigger?: SyncTrigger };
      if (
        body?.trigger === "manual" ||
        body?.trigger === "auto" ||
        body?.trigger === "cli"
      ) {
        trigger = body.trigger;
      }
    } catch {
      // Optional JSON body
    }

    const result = await syncService.runSync(trigger);
    return c.json(result);
  });

  app.get("/api/sync/status", (c) => {
    return c.json(syncService.getSyncStatus());
  });

  app.get("/api/offers", (c) => {
    const result = offersService.queryOffers({
      window: c.req.query("window"),
      chainIdsParam: c.req.query("chainIds"),
      categoryId: c.req.query("categoryId"),
      q: c.req.query("q"),
      includeNonFood: c.req.query("includeNonFood"),
      sort: c.req.query("sort"),
    });

    return c.json(result);
  });

  app.get("/api/shopping-list", (c) => {
    const context = parseWarningContextQuery(
      c.req.query("chainIds"),
      c.req.query("includeNonFood"),
    );
    return c.json(shoppingListService.listEntries(context));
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
      const { entry, created } = shoppingListService.createEntry(body, context);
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

  app.patch("/api/shopping-list/:id", async (c) => {
    const id = parseEntryId(c.req.param("id"));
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
      const updated = shoppingListService.updateEntry(id, body, context);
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

  app.delete("/api/shopping-list/:id", (c) => {
    const id = parseEntryId(c.req.param("id"));
    if (id === null) {
      return c.json({ error: "Ugyldigt id" }, 400);
    }

    try {
      shoppingListService.deleteEntry(id);
      return c.json({ deleted: true, id });
    } catch (error) {
      if (error instanceof ShoppingListNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/shopping-list", (c) => {
    const scope = c.req.query("scope");
    if (scope !== "checked" && scope !== "all") {
      return c.json(
        { error: "scope skal være 'checked' eller 'all'" },
        400,
      );
    }

    const result = shoppingListService.clearEntries(scope);
    return c.json(result);
  });

  if (options.staticDir && fs.existsSync(options.staticDir)) {
    const resolvedStaticDir = path.resolve(options.staticDir);
    const relativeRoot = path.relative(process.cwd(), resolvedStaticDir) || ".";
    const indexHtmlPath = path.join(resolvedStaticDir, "index.html");

    app.use("/*", serveStatic({ root: relativeRoot }));

    if (fs.existsSync(indexHtmlPath)) {
      app.get("*", (c) => {
        if (c.req.path.startsWith("/api/")) {
          return c.json({ error: "Not found" }, 404);
        }
        return c.html(fs.readFileSync(indexHtmlPath, "utf8"));
      });
    }
  }

  return app;
}
