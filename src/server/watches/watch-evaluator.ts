import { and, eq, gte, inArray } from "drizzle-orm";
import type {
  StandardUnit,
  WatchConditionType,
  WatchTargetType,
} from "../../shared/types.js";
import { matchesSearchQuery } from "../../shared/offer-search.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import { type AppDatabase, queryInChunks } from "../db/database.js";
import {
  type LinkedProduct,
  linkedProductsColumn,
  parseLinkedProducts,
  primaryLinkedProduct,
} from "../db/offer-product-links.js";
import { categories, offers, watches, watchMatches } from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { SettingsService } from "../settings/settings-service.js";
import {
  WatchEventBus,
  type WatchMatchedEvent,
} from "./watch-events.js";
import { parseWatchChainIdsJson } from "./watch-service.js";

const PRICE_EPSILON = 1e-6;

function normalizeText(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function tokenizeWords(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9æøåäöü]+/i)
    .filter((token) => token.length > 0);
}

function matchesBrandQuery(
  query: string,
  offerBrand: string | null,
  productBrand: string | null,
  offerTitle: string,
  productName: string | null,
): boolean {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) {
    return false;
  }

  const normalizedOfferBrand = normalizeText(offerBrand);
  if (normalizedOfferBrand && normalizedOfferBrand === normalizedQuery) {
    return true;
  }

  const normalizedProductBrand = normalizeText(productBrand);
  if (normalizedProductBrand && normalizedProductBrand === normalizedQuery) {
    return true;
  }

  // Fallback when upstream/classifier didn't extract a Brand: check whole-word tokens in title/productName
  if (!normalizedOfferBrand && !normalizedProductBrand) {
    const queryTokens = tokenizeWords(normalizedQuery);
    if (queryTokens.length === 0) {
      return false;
    }
    const titleTokens = new Set([
      ...tokenizeWords(offerTitle),
      ...tokenizeWords(productName ?? ""),
    ]);
    return queryTokens.every((token) => titleTokens.has(token));
  }

  return false;
}

export interface WatchEvaluationSummary {
  evaluatedOfferCount: number;
  activeWatchCount: number;
  newMatchesCreated: number;
  events: WatchMatchedEvent[];
}

export class WatchEvaluator {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly settingsService: SettingsService;
  private readonly eventBus: WatchEventBus;

  constructor(options: {
    db: AppDatabase;
    clock: Clock;
    settingsService?: SettingsService;
    eventBus?: WatchEventBus;
  }) {
    this.db = options.db;
    this.clock = options.clock;
    this.settingsService =
      options.settingsService ??
      new SettingsService({ db: options.db, clock: options.clock });
    this.eventBus = options.eventBus ?? new WatchEventBus();
  }

  async evaluateOffers(
    offerIds?: readonly string[],
  ): Promise<WatchEvaluationSummary> {
    const nowIso = this.clock().toISOString();

    const activeWatches = await this.db.db
      .select()
      .from(watches)
      .where(eq(watches.isActive, true))
      .all();

    if (activeWatches.length === 0) {
      return {
        evaluatedOfferCount: 0,
        activeWatchCount: 0,
        newMatchesCreated: 0,
        events: [],
      };
    }

    if (offerIds !== undefined && offerIds.length === 0) {
      return {
        evaluatedOfferCount: 0,
        activeWatchCount: activeWatches.length,
        newMatchesCreated: 0,
        events: [],
      };
    }

    // Active and upcoming offers only (validTo >= nowIso). Expired offers are excluded.
    // Chunk IN(...) lists so D1's 100-parameter limit is never exceeded on large syncs.
    type CandidateRow = {
      offer: typeof offers.$inferSelect;
      productsJson: string | null;
      categoryName: string | null;
    };

    const queryCandidates = async (chunk?: readonly string[]) =>
      this.db.db
        .select({
          offer: offers,
          productsJson: linkedProductsColumn,
          categoryName: categories.name,
        })
        .from(offers)
        .leftJoin(categories, eq(offers.categoryId, categories.id))
        .where(
          chunk !== undefined
            ? and(inArray(offers.id, [...chunk]), gte(offers.validTo, nowIso))
            : gte(offers.validTo, nowIso),
        )
        .all();

    const candidateRows: CandidateRow[] =
      offerIds === undefined
        ? await queryCandidates()
        : await queryInChunks(offerIds, (chunk) => queryCandidates(chunk));

    if (candidateRows.length === 0) {
      return {
        evaluatedOfferCount: 0,
        activeWatchCount: activeWatches.length,
        newMatchesCreated: 0,
        events: [],
      };
    }

    const categoryRows = await this.db.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .all();
    const categoryNamesById = new Map(categoryRows.map((c) => [c.id, c.name]));

    const productsByOfferId = new Map(
      candidateRows.map((row) => [
        row.offer.id,
        parseLinkedProducts(row.productsJson),
      ]),
    );

    const settings = await this.settingsService.getSettings();
    const defaultActiveChainIds = new Set(settings.defaultChainIds);

    const emittedEvents: WatchMatchedEvent[] = [];

    for (const watch of activeWatches) {
      const explicitChainIds = parseWatchChainIdsJson(watch.chainIdsJson);
      const allowedChainIds =
        explicitChainIds !== null
          ? new Set(explicitChainIds)
          : defaultActiveChainIds;

      if (allowedChainIds.size === 0) {
        continue;
      }

      const targetType = watch.targetType as WatchTargetType;
      const conditionType = watch.conditionType as WatchConditionType;

      for (const row of candidateRows) {
        const { offer } = row;

        if (!allowedChainIds.has(offer.chainId)) {
          continue;
        }

        const linkedProducts = productsByOfferId.get(offer.id) ?? [];
        const resolvedCategoryId =
          offer.categoryId ??
          primaryLinkedProduct(linkedProducts)?.categoryId ??
          null;
        const resolvedCategoryName =
          row.categoryName ??
          (resolvedCategoryId
            ? (categoryNamesById.get(resolvedCategoryId) ?? null)
            : null);

        if (
          !this.matchesTarget({
            targetType,
            targetProductId: watch.targetProductId,
            targetCategoryId: watch.targetCategoryId,
            targetItemTypeId: watch.targetItemTypeId,
            targetQuery: watch.targetQuery,
            offer,
            linkedProducts,
            resolvedCategoryId,
            categoryName: resolvedCategoryName,
          })
        ) {
          continue;
        }

        if (
          !this.matchesCondition({
            conditionType,
            thresholdValue: watch.thresholdValue,
            thresholdUnit: (watch.thresholdUnit as StandardUnit | null) ?? null,
            offer,
            // Only a Watch on a Product is about one of the Offer's Products.
            watchedProduct:
              targetType === "product"
                ? linkedProducts.find((p) => p.id === watch.targetProductId)
                : undefined,
          })
        ) {
          continue;
        }

        const inserted = await this.db.db
          .insert(watchMatches)
          .values({
            watchId: watch.id,
            offerId: offer.id,
            isSeen: false,
            seenAt: null,
            matchedAt: nowIso,
          })
          .onConflictDoNothing({
            target: [watchMatches.watchId, watchMatches.offerId],
          })
          .returning({ id: watchMatches.id })
          .get();

        if (inserted) {
          const event: WatchMatchedEvent = {
            watchMatchId: inserted.id,
            watchId: watch.id,
            watchName: watch.name,
            watchTargetType: targetType,
            watchConditionType: conditionType,
            offerId: offer.id,
            chainId: offer.chainId,
            productId:
              targetType === "product"
                ? watch.targetProductId
                : (primaryLinkedProduct(linkedProducts)?.id ?? null),
            categoryId: resolvedCategoryId,
            totalPrice: offer.totalPrice,
            unitPriceMin: offer.unitPriceMin,
            standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
            matchedAt: nowIso,
          };
          emittedEvents.push(event);
          this.eventBus.emitWatchMatched(event);
        }
      }
    }

    return {
      evaluatedOfferCount: candidateRows.length,
      activeWatchCount: activeWatches.length,
      newMatchesCreated: emittedEvents.length,
      events: emittedEvents,
    };
  }

  private matchesTarget(params: {
    targetType: WatchTargetType;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetItemTypeId: string | null;
    targetQuery: string | null;
    offer: typeof offers.$inferSelect;
    /** The Offer's linked Products: a target matches when any one does (ADR-0010). */
    linkedProducts: readonly LinkedProduct[];
    resolvedCategoryId: string | null;
    categoryName: string | null;
  }): boolean {
    switch (params.targetType) {
      case "product":
        return (
          params.targetProductId !== null &&
          params.linkedProducts.some((p) => p.id === params.targetProductId)
        );
      case "category":
        return (
          params.targetCategoryId !== null &&
          params.resolvedCategoryId === params.targetCategoryId
        );
      case "item_type":
        // A Watch whose Item Type is gone matches nothing, as no Product has it.
        return (
          params.targetItemTypeId !== null &&
          params.linkedProducts.some(
            (p) => p.itemTypeId === params.targetItemTypeId,
          )
        );
      case "brand": {
        const query = params.targetQuery;
        if (query === null) {
          return false;
        }
        const matchesWith = (product: LinkedProduct | null) =>
          matchesBrandQuery(
            query,
            params.offer.brand,
            product?.brand ?? null,
            params.offer.title,
            product?.name ?? null,
          );
        // Without a linked Product, the Offer's own Brand and title still count.
        return params.linkedProducts.length > 0
          ? params.linkedProducts.some(matchesWith)
          : matchesWith(null);
      }
      case "keyword":
        return (
          params.targetQuery !== null &&
          matchesSearchQuery(
            {
              title: params.offer.title,
              description: params.offer.description,
              brand: params.offer.brand,
              categoryName: params.categoryName,
              products: params.linkedProducts,
            },
            params.targetQuery,
          )
        );
    }
  }

  private matchesCondition(params: {
    conditionType: WatchConditionType;
    thresholdValue: number | null;
    thresholdUnit: StandardUnit | null;
    offer: typeof offers.$inferSelect;
    watchedProduct: LinkedProduct | undefined;
  }): boolean {
    switch (params.conditionType) {
      case "any":
        return true;
      case "max_total_price":
        return (
          params.thresholdValue !== null &&
          params.offer.totalPrice <= params.thresholdValue + PRICE_EPSILON
        );
      case "max_unit_price": {
        const { unitPriceMin } = productUnitPrice(
          params.offer,
          params.watchedProduct,
        );
        return (
          params.thresholdValue !== null &&
          params.thresholdUnit !== null &&
          unitPriceMin !== null &&
          params.offer.standardUnit === params.thresholdUnit &&
          unitPriceMin <= params.thresholdValue + PRICE_EPSILON
        );
      }
    }
  }
}
