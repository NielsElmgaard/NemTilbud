import { asc, desc, eq } from "drizzle-orm";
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
import { type AppDatabase, getAffectedRows } from "../db/database.js";
import { hydrateProductsAndCategories } from "../db/hydration.js";
import {
  linkedProductIdsColumn,
  parseLinkedProductIds,
  primaryLinkedProduct,
} from "../db/offer-product-links.js";
import {
  categories,
  chains,
  itemTypes,
  offers,
  products,
  watches,
  watchMatches,
} from "../db/schema.js";
import { validateChainIdList } from "../db/validation.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { toMemberPricingDto } from "../offers/member-pricing-dto.js";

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
  "item_type",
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

  async listWatches(): Promise<WatchesResponse> {
    const rows = await this.db.db
      .select({
        watch: watches,
        productName: products.name,
        categoryName: categories.name,
        itemTypeName: itemTypes.name,
      })
      .from(watches)
      .leftJoin(products, eq(watches.targetProductId, products.id))
      .leftJoin(categories, eq(watches.targetCategoryId, categories.id))
      .leftJoin(itemTypes, eq(watches.targetItemTypeId, itemTypes.id))
      .orderBy(desc(watches.isActive), desc(watches.id))
      .all();

    return {
      watches: rows.map((row) => this.mapWatchRow(row)),
    };
  }

  async getWatchById(id: number): Promise<WatchDto | null> {
    const row = await this.db.db
      .select({
        watch: watches,
        productName: products.name,
        categoryName: categories.name,
        itemTypeName: itemTypes.name,
      })
      .from(watches)
      .leftJoin(products, eq(watches.targetProductId, products.id))
      .leftJoin(categories, eq(watches.targetCategoryId, categories.id))
      .leftJoin(itemTypes, eq(watches.targetItemTypeId, itemTypes.id))
      .where(eq(watches.id, id))
      .get();

    if (!row) {
      return null;
    }

    return this.mapWatchRow(row);
  }

  async createWatch(input: CreateWatchRequest): Promise<WatchDto> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new WatchValidationError("Ugyldig forespørgsel");
    }

    const validated = await this.validateWatchFields({
      name: input.name,
      targetType: input.targetType,
      targetProductId: input.targetProductId ?? null,
      targetCategoryId: input.targetCategoryId ?? null,
      targetItemTypeId: input.targetItemTypeId ?? null,
      targetQuery: input.targetQuery ?? null,
      conditionType: input.conditionType,
      thresholdValue: input.thresholdValue ?? null,
      thresholdUnit: input.thresholdUnit ?? null,
      chainIds: input.chainIds ?? null,
      isActive: input.isActive ?? true,
    });

    const nowIso = this.clock().toISOString();

    const inserted = await this.db.db
      .insert(watches)
      .values({
        name: validated.name,
        targetType: validated.targetType,
        targetProductId: validated.targetProductId,
        targetCategoryId: validated.targetCategoryId,
        targetItemTypeId: validated.targetItemTypeId,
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

    if (!inserted) {
      throw new Error("Kunne ikke oprette overvågning.");
    }

    const created = await this.getWatchById(inserted.id);
    if (!created) {
      throw new WatchNotFoundError(`Watch not found: ${inserted.id}`);
    }
    return created;
  }

  async updateWatch(id: number, patch: UpdateWatchRequest): Promise<WatchDto> {
    const existing = await this.db.db
      .select()
      .from(watches)
      .where(eq(watches.id, id))
      .get();

    if (!existing) {
      throw new WatchNotFoundError(`Watch not found: ${id}`);
    }

    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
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

    const nextTargetItemTypeId =
      patch.targetItemTypeId !== undefined
        ? patch.targetItemTypeId
        : targetTypeChanged
          ? null
          : existing.targetItemTypeId;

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

    const validated = await this.validateWatchFields({
      name: nextName,
      targetType: nextTargetType,
      targetProductId: nextTargetProductId,
      targetCategoryId: nextTargetCategoryId,
      targetItemTypeId: nextTargetItemTypeId,
      targetQuery: nextTargetQuery,
      conditionType: nextConditionType,
      thresholdValue: nextThresholdValue,
      thresholdUnit: nextThresholdUnit,
      chainIds: nextChainIds,
      isActive: nextIsActive,
    });

    const nowIso = this.clock().toISOString();

    await this.db.db
      .update(watches)
      .set({
        name: validated.name,
        targetType: validated.targetType,
        targetProductId: validated.targetProductId,
        targetCategoryId: validated.targetCategoryId,
        targetItemTypeId: validated.targetItemTypeId,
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

    const updated = await this.getWatchById(id);
    if (!updated) {
      throw new WatchNotFoundError(`Watch not found: ${id}`);
    }
    return updated;
  }

  async deleteWatch(id: number): Promise<DeleteWatchResponse> {
    const result = await this.db.db
      .delete(watches)
      .where(eq(watches.id, id))
      .run();

    if (getAffectedRows(result) === 0) {
      throw new WatchNotFoundError(`Watch not found: ${id}`);
    }

    return { deleted: true, id };
  }

  async listWatchMatches(options?: {
    unreadOnly?: boolean;
    watchId?: number;
  }): Promise<WatchMatchesResponse> {
    const allRows = await this.db.db
      .select({
        match: watchMatches,
        watch: watches,
        offer: offers,
        offerProductIdsJson: linkedProductIdsColumn,
        chain: chains,
        itemTypeName: itemTypes.name,
      })
      .from(watchMatches)
      .innerJoin(watches, eq(watchMatches.watchId, watches.id))
      .innerJoin(offers, eq(watchMatches.offerId, offers.id))
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .leftJoin(itemTypes, eq(watches.targetItemTypeId, itemTypes.id))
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

    const matches = await this.hydrateWatchMatchRows(filteredRows);

    return {
      matches,
      unreadCount,
      totalCount: allRows.length,
    };
  }

  async getWatchMatchById(id: number): Promise<WatchMatchDto | null> {
    const row = await this.db.db
      .select({
        match: watchMatches,
        watch: watches,
        offer: offers,
        offerProductIdsJson: linkedProductIdsColumn,
        chain: chains,
        itemTypeName: itemTypes.name,
      })
      .from(watchMatches)
      .innerJoin(watches, eq(watchMatches.watchId, watches.id))
      .innerJoin(offers, eq(watchMatches.offerId, offers.id))
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .leftJoin(itemTypes, eq(watches.targetItemTypeId, itemTypes.id))
      .where(eq(watchMatches.id, id))
      .get();

    if (!row) {
      return null;
    }

    const hydrated = await this.hydrateWatchMatchRows([row]);
    return hydrated[0] ?? null;
  }

  async markWatchMatchSeen(id: number, seen = true): Promise<WatchMatchDto> {
    if (typeof seen !== "boolean") {
      throw new WatchValidationError("seen skal være en boolean");
    }

    const existing = await this.db.db
      .select({ id: watchMatches.id })
      .from(watchMatches)
      .where(eq(watchMatches.id, id))
      .get();

    if (!existing) {
      throw new WatchNotFoundError(`Fund ikke fundet: ${id}`);
    }

    const nowIso = this.clock().toISOString();

    await this.db.db
      .update(watchMatches)
      .set({
        isSeen: seen,
        seenAt: seen ? nowIso : null,
      })
      .where(eq(watchMatches.id, id))
      .run();

    const updated = await this.getWatchMatchById(id);
    if (!updated) {
      throw new WatchNotFoundError(`Fund ikke fundet: ${id}`);
    }
    return updated;
  }

  async markAllWatchMatchesSeen(): Promise<MarkAllWatchMatchesSeenResponse> {
    const nowIso = this.clock().toISOString();

    const result = await this.db.db
      .update(watchMatches)
      .set({
        isSeen: true,
        seenAt: nowIso,
      })
      .where(eq(watchMatches.isSeen, false))
      .run();

    return {
      updatedCount: getAffectedRows(result),
      unreadCount: 0,
    };
  }

  private async hydrateWatchMatchRows(
    rows: ReadonlyArray<{
      match: typeof watchMatches.$inferSelect;
      watch: typeof watches.$inferSelect;
      offer: typeof offers.$inferSelect;
      offerProductIdsJson: string;
      chain: typeof chains.$inferSelect;
      itemTypeName: string | null;
    }>,
  ): Promise<WatchMatchDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const nowIso = this.clock().toISOString();

    // A match names the watched Product when the Offer links to it, else the
    // Offer's primary Product (ADR-0010).
    const matchedProductIdByMatchId = new Map(
      rows.map((row) => {
        const linked = parseLinkedProductIds(row.offerProductIdsJson);
        const watched = row.watch.targetProductId;
        return [
          row.match.id,
          (watched && linked.includes(watched)
            ? watched
            : primaryLinkedProduct(linked)) ?? null,
        ];
      }),
    );

    const productIds = new Set<string>();
    const categoryIds = new Set<string>();
    for (const row of rows) {
      const productId = matchedProductIdByMatchId.get(row.match.id);
      if (productId) {
        productIds.add(productId);
      }
      if (row.offer.categoryId) {
        categoryIds.add(row.offer.categoryId);
      }
    }

    const { productsById, categoriesById } = await hydrateProductsAndCategories(
      this.db,
      productIds,
      categoryIds,
    );

    return rows.map((row) => {
      const { match, watch, offer, chain } = row;
      const productId = matchedProductIdByMatchId.get(match.id) ?? null;
      const product = productId ? productsById.get(productId) : undefined;
      const resolvedCategoryId = offer.categoryId ?? product?.categoryId ?? null;
      const category = resolvedCategoryId
        ? categoriesById.get(resolvedCategoryId)
        : undefined;

      return {
        id: match.id,
        watchId: match.watchId,
        watchName: watch.name,
        watchTargetType: watch.targetType as WatchTargetType,
        watchItemTypeName:
          watch.targetType === "item_type" ? row.itemTypeName : null,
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
          productId,
          productName: product?.name ?? null,
          brand: offer.brand ?? product?.brand ?? null,
          categoryId: resolvedCategoryId,
          categoryName: category?.name ?? null,
          unitPriceMin: offer.unitPriceMin,
          unitPriceMax: offer.unitPriceMax,
          standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
          minBuyQuantity: offer.minBuyQuantity,
          packSizeDisplay: offer.packSizeDisplay,
          ...toMemberPricingDto(offer),
        },
        isSeen: match.isSeen,
        seenAt: match.seenAt,
        matchedAt: match.matchedAt,
      };
    });
  }

  private async validateWatchFields(input: {
    name: string | undefined;
    targetType: WatchTargetType;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetItemTypeId: string | null;
    targetQuery: string | null;
    conditionType: WatchConditionType;
    thresholdValue: number | null;
    thresholdUnit: StandardUnit | null;
    chainIds: string[] | null;
    isActive: boolean;
  }): Promise<{
    name: string;
    targetType: WatchTargetType;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetItemTypeId: string | null;
    targetQuery: string | null;
    conditionType: WatchConditionType;
    thresholdValue: number | null;
    thresholdUnit: StandardUnit | null;
    chainIds: string[] | null;
    isActive: boolean;
  }> {
    if (
      typeof input.targetType !== "string" ||
      !VALID_TARGET_TYPES.has(input.targetType)
    ) {
      throw new WatchValidationError(
        "targetType skal være 'product', 'brand', 'category', 'item_type' eller 'keyword'",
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
    let targetItemTypeId: string | null = null;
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
      const product = await this.db.db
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
      const category = await this.db.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.id, rawId))
        .get();
      if (!category) {
        throw new WatchNotFoundError(`Kategori ikke fundet: ${rawId}`);
      }
      targetCategoryId = category.id;
      derivedName = category.name;
    } else if (input.targetType === "item_type") {
      const rawId =
        typeof input.targetItemTypeId === "string"
          ? input.targetItemTypeId.trim()
          : "";
      if (!rawId) {
        throw new WatchValidationError("targetItemTypeId skal angives");
      }
      const itemType = await this.db.db
        .select({ id: itemTypes.id, name: itemTypes.name })
        .from(itemTypes)
        .where(eq(itemTypes.id, rawId))
        .get();
      if (!itemType) {
        throw new WatchNotFoundError(`Vareart ikke fundet: ${rawId}`);
      }
      targetItemTypeId = itemType.id;
      derivedName = itemType.name;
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
      const chainRows = await this.db.db
        .select({ id: chains.id })
        .from(chains)
        .all();
      const knownChains = new Set(chainRows.map((c) => c.id));
      validatedChainIds = validateChainIdList(input.chainIds, knownChains, {
        fieldName: "chainIds",
        emptyMessage:
          "chainIds must contain at least one valid Chain ID or be null",
        createError: (message) => new WatchValidationError(message),
      });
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
      targetItemTypeId,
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
    itemTypeName: string | null;
  }): WatchDto {
    return {
      id: row.watch.id,
      name: row.watch.name,
      targetType: row.watch.targetType as WatchTargetType,
      targetProductId: row.watch.targetProductId,
      targetProductName: row.productName,
      targetCategoryId: row.watch.targetCategoryId,
      targetCategoryName: row.categoryName,
      targetItemTypeId: row.watch.targetItemTypeId,
      targetItemTypeName: row.itemTypeName,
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
