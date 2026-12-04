import { asc, desc, eq, inArray } from "drizzle-orm";
import type {
  CreateWatchRequest,
  DeleteWatchResponse,
  MarkAllWatchMatchesSeenResponse,
  StandardUnit,
  UpdateWatchRequest,
  WatchConditionType,
  WatchDto,
  WatchesResponse,
  WatchMatchDto,
  WatchMatchesResponse,
  WatchTargetType,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/client.js";
import {
  categories,
  chains,
  offers,
  products,
  watches,
  watchMatches,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";

export class WatchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatchValidationError";
  }
}

export class WatchNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatchNotFoundError";
  }
}

const VALID_TARGET_TYPES: ReadonlySet<string> = new Set([
  "product",
  "brand",
  "category",
  "keyword",
]);

const VALID_CONDITION_TYPES: ReadonlySet<string> = new Set([
  "any",
  "max_total_price",
  "max_unit_price",
]);

const VALID_STANDARD_UNITS: ReadonlySet<string> = new Set(["kg", "l", "stk"]);

const MAX_NAME_LENGTH = 160;
const MAX_QUERY_LENGTH = 160;

export function parseWatchChainIdsJson(raw: string | null): string[] | null {
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Fallback to null if corrupted
  }
  return null;
}

export class WatchService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;

  constructor(options: { db: AppDatabase; clock: Clock }) {
    this.db = options.db;
    this.clock = options.clock;
  }

  listWatches(): WatchesResponse {
    const rows = this.db.db
      .select({
        watch: watches,
        productName: products.name,
        categoryName: categories.name,
      })
      .from(watches)
      .leftJoin(products, eq(watches.targetProductId, products.id))
      .leftJoin(categories, eq(watches.targetCategoryId, categories.id))
      .orderBy(desc(watches.isActive), desc(watches.id))
      .all();

    return {
      watches: rows.map((row) => this.mapWatchRow(row)),
    };
  }

  getWatchById(id: number): WatchDto | null {
    const row = this.db.db
      .select({
        watch: watches,
        productName: products.name,
        categoryName: categories.name,
      })
      .from(watches)
      .leftJoin(products, eq(watches.targetProductId, products.id))
      .leftJoin(categories, eq(watches.targetCategoryId, categories.id))
      .where(eq(watches.id, id))
      .get();

    if (!row) {
      return null;
    }

    return this.mapWatchRow(row);
  }

  createWatch(input: CreateWatchRequest): WatchDto {
    if (!input || typeof input !== "object") {
      throw new WatchValidationError("Ugyldig forespørgsel");
    }

    const validated = this.validateWatchFields({
      name: input.name,
      targetType: input.targetType,
      targetProductId: input.targetProductId ?? null,
      targetCategoryId: input.targetCategoryId ?? null,
      targetQuery: input.targetQuery ?? null,
      conditionType: input.conditionType,
      thresholdValue: input.thresholdValue ?? null,
      thresholdUnit: input.thresholdUnit ?? null,
      chainIds: input.chainIds ?? null,
      isActive: input.isActive ?? true,
    });

    const nowIso = this.clock().toISOString();

    const inserted = this.db.db
      .insert(watches)
      .values({
        name: validated.name,
        targetType: validated.targetType,
        targetProductId: validated.targetProductId,
        targetCategoryId: validated.targetCategoryId,
        targetQuery: validated.targetQuery,
        conditionType: validated.conditionType,
        thresholdValue: validated.thresholdValue,
        thresholdUnit: validated.thresholdUnit,
        chainIdsJson:
          validated.chainIds === null
            ? null
            : JSON.stringify(validated.chainIds),
        isActive: validated.isActive,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning({ id: watches.id })
      .get();

    const created = this.getWatchById(inserted.id);
    if (!created) {
      throw new WatchNotFoundError(`Overvågning ikke fundet: ${inserted.id}`);
    }
    return created;
  }

  updateWatch(id: number, patch: UpdateWatchRequest): WatchDto {
    const existing = this.db.db
      .select()
      .from(watches)
      .where(eq(watches.id, id))
      .get();

    if (!existing) {
      throw new WatchNotFoundError(`Overvågning ikke fundet: ${id}`);
    }

    if (!patch || typeof patch !== "object") {
      throw new WatchValidationError("Ugyldig opdatering");
    }

    const nextTargetType = (
      patch.targetType !== undefined ? patch.targetType : existing.targetType
    ) as WatchTargetType;
    const targetTypeChanged =
      patch.targetType !== undefined && patch.targetType !== existing.targetType;

    const nextConditionType = (
      patch.conditionType !== undefined
        ? patch.conditionType
        : existing.conditionType
    ) as WatchConditionType;

    const nextTargetProductId =
      patch.targetProductId !== undefined
        ? patch.targetProductId
        : targetTypeChanged
          ? null
          : existing.targetProductId;

    const nextTargetCategoryId =
      patch.targetCategoryId !== undefined
        ? patch.targetCategoryId
        : targetTypeChanged
          ? null
          : existing.targetCategoryId;

    const nextTargetQuery =
      patch.targetQuery !== undefined
        ? patch.targetQuery
        : targetTypeChanged
          ? null
          : existing.targetQuery;

    const nextThresholdValue =
      patch.thresholdValue !== undefined
        ? patch.thresholdValue
        : nextConditionType === "any"
          ? null
          : existing.thresholdValue;

    const nextThresholdUnit = (
      patch.thresholdUnit !== undefined
        ? patch.thresholdUnit
        : nextConditionType === "max_unit_price"
          ? existing.thresholdUnit
          : null
    ) as StandardUnit | null;

    const nextChainIds =
      patch.chainIds !== undefined
        ? patch.chainIds
        : parseWatchChainIdsJson(existing.chainIdsJson);

    const nextIsActive =
      patch.isActive !== undefined ? patch.isActive : existing.isActive;

    const nextName = patch.name !== undefined ? patch.name : existing.name;

    const validated = this.validateWatchFields({
      name: nextName,
      targetType: nextTargetType,
      targetProductId: nextTargetProductId,
      targetCategoryId: nextTargetCategoryId,
      targetQuery: nextTargetQuery,
      conditionType: nextConditionType,
      thresholdValue: nextThresholdValue,
      thresholdUnit: nextThresholdUnit,
      chainIds: nextChainIds,
      isActive: nextIsActive,
    });

    const nowIso = this.clock().toISOString();

    this.db.db
      .update(watches)
      .set({
        name: validated.name,
        targetType: validated.targetType,
        targetProductId: validated.targetProductId,
        targetCategoryId: validated.targetCategoryId,
        targetQuery: validated.targetQuery,
        conditionType: validated.conditionType,
        thresholdValue: validated.thresholdValue,
        thresholdUnit: validated.thresholdUnit,
        chainIdsJson:
          validated.chainIds === null
            ? null
            : JSON.stringify(validated.chainIds),
        isActive: validated.isActive,
        updatedAt: nowIso,
      })
      .where(eq(watches.id, id))
      .run();

    const updated = this.getWatchById(id);
    if (!updated) {
      throw new WatchNotFoundError(`Overvågning ikke fundet: ${id}`);
    }
    return updated;
  }

  deleteWatch(id: number): DeleteWatchResponse {
    const result = this.db.db
      .delete(watches)
      .where(eq(watches.id, id))
      .run();

    if (result.changes === 0) {
      throw new WatchNotFoundError(`Overvågning ikke fundet: ${id}`);
    }

    return { deleted: true, id };
  }

  listWatchMatches(options?: {
    unreadOnly?: boolean;
    watchId?: number;
  }): WatchMatchesResponse {
    const allRows = this.db.db
      .select({
        match: watchMatches,
        watch: watches,
        offer: offers,
        chain: chains,
      })
      .from(watchMatches)
      .innerJoin(watches, eq(watchMatches.watchId, watches.id))
      .innerJoin(offers, eq(watchMatches.offerId, offers.id))
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .orderBy(
        asc(watchMatches.isSeen),
        desc(watchMatches.matchedAt),
        desc(watchMatches.id),
      )
      .all();

    const unreadCount = allRows.reduce(
      (sum, row) => sum + (row.match.isSeen ? 0 : 1),
      0,
    );

    const filteredRows = allRows.filter((row) => {
      if (options?.unreadOnly && row.match.isSeen) {
        return false;
      }
      if (
        options?.watchId !== undefined &&
        row.match.watchId !== options.watchId
      ) {
        return false;
      }
      return true;
    });

    const matches = this.hydrateWatchMatchRows(filteredRows);

    return {
      matches,
      unreadCount,
      totalCount: allRows.length,
    };
  }

  getWatchMatchById(id: number): WatchMatchDto | null {
    const row = this.db.db
      .select({
        match: watchMatches,
        watch: watches,
        offer: offers,
        chain: chains,
      })
      .from(watchMatches)
      .innerJoin(watches, eq(watchMatches.watchId, watches.id))
      .innerJoin(offers, eq(watchMatches.offerId, offers.id))
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .where(eq(watchMatches.id, id))
      .get();

    if (!row) {
      return null;
    }

    return this.hydrateWatchMatchRows([row])[0] ?? null;
  }

  markWatchMatchSeen(id: number, seen = true): WatchMatchDto {
    if (typeof seen !== "boolean") {
      throw new WatchValidationError("seen skal være en boolean");
    }

    const existing = this.db.db
      .select({ id: watchMatches.id })
      .from(watchMatches)
      .where(eq(watchMatches.id, id))
      .get();

    if (!existing) {
      throw new WatchNotFoundError(`Fund ikke fundet: ${id}`);
    }

    const nowIso = this.clock().toISOString();

    this.db.db
      .update(watchMatches)
      .set({
        isSeen: seen,
        seenAt: seen ? nowIso : null,
      })
      .where(eq(watchMatches.id, id))
      .run();

    const updated = this.getWatchMatchById(id);
    if (!updated) {
      throw new WatchNotFoundError(`Fund ikke fundet: ${id}`);
    }
    return updated;
  }

  markAllWatchMatchesSeen(): MarkAllWatchMatchesSeenResponse {
    const nowIso = this.clock().toISOString();

    const result = this.db.db
      .update(watchMatches)
      .set({
        isSeen: true,
        seenAt: nowIso,
      })
      .where(eq(watchMatches.isSeen, false))
      .run();

    return {
      updatedCount: result.changes,
      unreadCount: 0,
    };
  }

  private hydrateWatchMatchRows(
    rows: ReadonlyArray<{
      match: typeof watchMatches.$inferSelect;
      watch: typeof watches.$inferSelect;
      offer: typeof offers.$inferSelect;
      chain: typeof chains.$inferSelect;
    }>,
  ): WatchMatchDto[] {
    if (rows.length === 0) {
      return [];
    }

    const nowIso = this.clock().toISOString();

    const productIds = new Set<string>();
    const categoryIds = new Set<string>();
    for (const row of rows) {
      if (row.offer.productId) {
        productIds.add(row.offer.productId);
      }
      if (row.offer.categoryId) {
        categoryIds.add(row.offer.categoryId);
      }
    }

    const productsById = new Map<
      string,
      { id: string; name: string; brand: string | null; categoryId: string }
    >();
    if (productIds.size > 0) {
      const productRows = this.db.db
        .select({
          id: products.id,
          name: products.name,
          brand: products.brand,
          categoryId: products.categoryId,
        })
        .from(products)
        .where(inArray(products.id, [...productIds]))
        .all();
      for (const product of productRows) {
        productsById.set(product.id, product);
        categoryIds.add(product.categoryId);
      }
    }

    const categoriesById = new Map<string, { id: string; name: string }>();
    if (categoryIds.size > 0) {
      const categoryRows = this.db.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(inArray(categories.id, [...categoryIds]))
        .all();
      for (const category of categoryRows) {
        categoriesById.set(category.id, category);
      }
    }

    return rows.map((row) => {
      const { match, watch, offer, chain } = row;
      const product = offer.productId
        ? productsById.get(offer.productId)
        : undefined;
      const resolvedCategoryId = offer.categoryId ?? product?.categoryId ?? null;
      const category = resolvedCategoryId
        ? categoriesById.get(resolvedCategoryId)
        : undefined;

      return {
        id: match.id,
        watchId: match.watchId,
        watchName: watch.name,
        watchTargetType: watch.targetType as WatchTargetType,
        watchConditionType: watch.conditionType as WatchConditionType,
        watchThresholdValue: watch.thresholdValue,
        watchThresholdUnit: (watch.thresholdUnit as StandardUnit | null) ?? null,
        offerId: match.offerId,
        offer: {
          id: offer.id,
          chainId: chain.id,
          chainName: chain.name,
          chainColor: chain.color,
          title: offer.title,
          description: offer.description,
          totalPrice: offer.totalPrice,
          currency: offer.currency,
          validFrom: offer.validFrom,
          validTo: offer.validTo,
          isNonFood: offer.isNonFood,
          isUpcoming: offer.validFrom > nowIso,
          isExpired: offer.validTo < nowIso,
          productId: offer.productId,
          productName: product?.name ?? null,
          brand: offer.brand ?? product?.brand ?? null,
          categoryId: resolvedCategoryId,
          categoryName: category?.name ?? null,
          unitPriceMin: offer.unitPriceMin,
          unitPriceMax: offer.unitPriceMax,
          standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
          minBuyQuantity: offer.minBuyQuantity,
          packSizeDisplay: offer.packSizeDisplay,
        },
        isSeen: match.isSeen,
        seenAt: match.seenAt,
        matchedAt: match.matchedAt,
      };
    });
  }

  private validateWatchFields(input: {
    name: string | undefined;
    targetType: WatchTargetType;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetQuery: string | null;
    conditionType: WatchConditionType;
    thresholdValue: number | null;
    thresholdUnit: StandardUnit | null;
    chainIds: string[] | null;
    isActive: boolean;
  }): {
    name: string;
    targetType: WatchTargetType;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetQuery: string | null;
    conditionType: WatchConditionType;
    thresholdValue: number | null;
    thresholdUnit: StandardUnit | null;
    chainIds: string[] | null;
    isActive: boolean;
  } {
    if (
      typeof input.targetType !== "string" ||
      !VALID_TARGET_TYPES.has(input.targetType)
    ) {
      throw new WatchValidationError(
        "targetType skal være 'product', 'brand', 'category' eller 'keyword'",
      );
    }

    if (
      typeof input.conditionType !== "string" ||
      !VALID_CONDITION_TYPES.has(input.conditionType)
    ) {
      throw new WatchValidationError(
        "conditionType skal være 'any', 'max_total_price' eller 'max_unit_price'",
      );
    }

    if (typeof input.isActive !== "boolean") {
      throw new WatchValidationError("isActive skal være en boolean");
    }

    let targetProductId: string | null = null;
    let targetCategoryId: string | null = null;
    let targetQuery: string | null = null;
    let derivedName = "";

    if (input.targetType === "product") {
      const rawId =
        typeof input.targetProductId === "string"
          ? input.targetProductId.trim()
          : "";
      if (!rawId) {
        throw new WatchValidationError("targetProductId skal angives");
      }
      const product = this.db.db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(eq(products.id, rawId))
        .get();
      if (!product) {
        throw new WatchNotFoundError(`Produkt ikke fundet: ${rawId}`);
      }
      targetProductId = product.id;
      derivedName = product.name;
    } else if (input.targetType === "category") {
      const rawId =
        typeof input.targetCategoryId === "string"
          ? input.targetCategoryId.trim()
          : "";
      if (!rawId) {
        throw new WatchValidationError("targetCategoryId skal angives");
      }
      const category = this.db.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.id, rawId))
        .get();
      if (!category) {
        throw new WatchNotFoundError(`Kategori ikke fundet: ${rawId}`);
      }
      targetCategoryId = category.id;
      derivedName = category.name;
    } else {
      const rawQuery =
        typeof input.targetQuery === "string" ? input.targetQuery.trim() : "";
      if (!rawQuery) {
        throw new WatchValidationError("targetQuery må ikke være tom");
      }
      if (rawQuery.length > MAX_QUERY_LENGTH) {
        throw new WatchValidationError(
          `targetQuery må højst være ${MAX_QUERY_LENGTH} tegn`,
        );
      }
      targetQuery = rawQuery;
      derivedName = rawQuery;
    }

    let thresholdValue: number | null = null;
    let thresholdUnit: StandardUnit | null = null;

    if (input.conditionType === "max_total_price") {
      if (
        typeof input.thresholdValue !== "number" ||
        !Number.isFinite(input.thresholdValue) ||
        input.thresholdValue <= 0
      ) {
        throw new WatchValidationError(
          "thresholdValue skal være et positivt tal ved max_total_price",
        );
      }
      thresholdValue = input.thresholdValue;
      thresholdUnit = null;
    } else if (input.conditionType === "max_unit_price") {
      if (
        typeof input.thresholdValue !== "number" ||
        !Number.isFinite(input.thresholdValue) ||
        input.thresholdValue <= 0
      ) {
        throw new WatchValidationError(
          "thresholdValue skal være et positivt tal ved max_unit_price",
        );
      }
      if (
        typeof input.thresholdUnit !== "string" ||
        !VALID_STANDARD_UNITS.has(input.thresholdUnit)
      ) {
        throw new WatchValidationError(
          "thresholdUnit skal være 'kg', 'l' eller 'stk' ved max_unit_price",
        );
      }
      thresholdValue = input.thresholdValue;
      thresholdUnit = input.thresholdUnit;
    }

    let validatedChainIds: string[] | null = null;
    if (input.chainIds !== null) {
      if (!Array.isArray(input.chainIds)) {
        throw new WatchValidationError("chainIds skal være en liste eller null");
      }
      const knownChains = new Set(
        this.db.db
          .select({ id: chains.id })
          .from(chains)
          .all()
          .map((c) => c.id),
      );
      const unique: string[] = [];
      const seen = new Set<string>();
      for (const id of input.chainIds) {
        if (typeof id !== "string" || !knownChains.has(id)) {
          throw new WatchValidationError(`Ukendt kæde-id: ${String(id)}`);
        }
        if (!seen.has(id)) {
          seen.add(id);
          unique.push(id);
        }
      }
      validatedChainIds = unique;
    }

    let finalName: string;
    if (input.name === undefined) {
      finalName = derivedName;
    } else if (typeof input.name !== "string") {
      throw new WatchValidationError("name skal være en tekststreng");
    } else {
      const trimmed = input.name.trim();
      finalName = trimmed.length > 0 ? trimmed : derivedName;
    }

    if (finalName.length > MAX_NAME_LENGTH) {
      throw new WatchValidationError(
        `name må højst være ${MAX_NAME_LENGTH} tegn`,
      );
    }

    return {
      name: finalName,
      targetType: input.targetType,
      targetProductId,
      targetCategoryId,
      targetQuery,
      conditionType: input.conditionType,
      thresholdValue,
      thresholdUnit,
      chainIds: validatedChainIds,
      isActive: input.isActive,
    };
  }

  private mapWatchRow(row: {
    watch: typeof watches.$inferSelect;
    productName: string | null;
    categoryName: string | null;
  }): WatchDto {
    return {
      id: row.watch.id,
      name: row.watch.name,
      targetType: row.watch.targetType as WatchTargetType,
      targetProductId: row.watch.targetProductId,
      targetProductName: row.productName,
      targetCategoryId: row.watch.targetCategoryId,
      targetCategoryName: row.categoryName,
      targetQuery: row.watch.targetQuery,
      conditionType: row.watch.conditionType as WatchConditionType,
      thresholdValue: row.watch.thresholdValue,
      thresholdUnit: (row.watch.thresholdUnit as StandardUnit | null) ?? null,
      chainIds: parseWatchChainIdsJson(row.watch.chainIdsJson),
      isActive: row.watch.isActive,
      createdAt: row.watch.createdAt,
      updatedAt: row.watch.updatedAt,
    };
  }
}
