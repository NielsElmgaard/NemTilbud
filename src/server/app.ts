import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { and, asc, eq, gt, gte, inArray, lte } from "drizzle-orm";
import { Hono } from "hono";
import type { OfferDto } from "../shared/types.js";
import type { AppDatabase } from "./db/client.js";
import { categories, chains, circulars, offers } from "./db/schema.js";
import type {
  CircularDataSource,
  Clock,
} from "./ingestion/circular-data-source.js";
import { SyncService, type SyncTrigger } from "./ingestion/sync-service.js";

export interface CreateAppOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
  clock?: Clock;
  staticDir?: string;
}

export function createApp(options: CreateAppOptions): Hono {
  const { db, dataSource } = options;
  const clock: Clock = options.clock ?? (() => new Date());
  const syncService = new SyncService({ db, dataSource, clock });

  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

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
    const nowIso = clock().toISOString();
    const windowParam = c.req.query("window") ?? "current";
    const includeNonFoodParam = c.req.query("includeNonFood");
    const chainIdsParam = c.req.query("chainIds");

    const conditions = [];

    if (windowParam === "current") {
      conditions.push(lte(offers.validFrom, nowIso));
      conditions.push(gte(offers.validTo, nowIso));
    } else if (windowParam === "upcoming") {
      conditions.push(gt(offers.validFrom, nowIso));
    }

    if (includeNonFoodParam === "false") {
      conditions.push(eq(offers.isNonFood, false));
    }

    if (chainIdsParam) {
      const ids = chainIdsParam
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length > 0) {
        conditions.push(inArray(offers.chainId, ids));
      }
    }

    const query = db.db
      .select({
        offer: offers,
        chain: chains,
        circular: circulars,
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .innerJoin(circulars, eq(offers.circularId, circulars.id));

    const rows = (
      conditions.length > 0 ? query.where(and(...conditions)) : query
    )
      .orderBy(asc(offers.title), asc(offers.totalPrice))
      .all();

    const mapped: OfferDto[] = rows.map(({ offer, chain, circular }) => ({
      id: offer.id,
      chainId: chain.id,
      chainName: chain.name,
      chainColor: chain.color,
      circularId: circular.id,
      circularLabel: circular.label,
      externalId: offer.externalId,
      title: offer.title,
      description: offer.description,
      totalPrice: offer.totalPrice,
      prePrice: offer.prePrice,
      currency: offer.currency,
      imageUrl: offer.imageUrl,
      validFrom: offer.validFrom,
      validTo: offer.validTo,
      isNonFood: offer.isNonFood,
      isUpcoming: offer.validFrom > nowIso,
      isExpired: offer.validTo < nowIso,
    }));

    return c.json({ offers: mapped });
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
