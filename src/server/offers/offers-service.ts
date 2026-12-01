import { and, asc, eq, gt, gte, inArray, lte } from "drizzle-orm";
import type {
  OfferDto,
  OfferSortMode,
  OffersResponse,
  OfferWindow,
  ProductOfferGroupDto,
  StandardUnit,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/client.js";
import { categories, chains, circulars, offers, products } from "../db/schema.js";
import {
  isGoodPriceVerdict,
  PriceHistoryService,
} from "../history/price-history-service.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { NextWeekWarningService } from "../warnings/next-week-warning-service.js";

export interface QueryOffersParams {
  window?: string;
  chainIdsParam?: string | undefined;
  categoryId?: string | undefined;
  q?: string | undefined;
  includeNonFood?: string | undefined;
  goodOffersOnly?: string | undefined;
  sort?: string | undefined;
}

function parseWindow(raw: string | undefined): OfferWindow {
  if (raw === "upcoming" || raw === "all" || raw === "current") {
    return raw;
  }
  return "current";
}

function parseSort(raw: string | undefined): {
  mode: OfferSortMode;
  explicit: boolean;
} {
  if (
    raw === "category" ||
    raw === "price_verdict" ||
    raw === "unit_price" ||
    raw === "total_price"
  ) {
    return { mode: raw, explicit: true };
  }
  return { mode: "category", explicit: false };
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a - b;
}

function compareOffersForBest(a: OfferDto, b: OfferDto): number {
  const minDiff = compareNullableAsc(a.unitPriceMin, b.unitPriceMin);
  if (minDiff !== 0) {
    return minDiff;
  }
  const maxDiff = compareNullableAsc(a.unitPriceMax, b.unitPriceMax);
  if (maxDiff !== 0) {
    return maxDiff;
  }
  const totalDiff = a.totalPrice - b.totalPrice;
  if (totalDiff !== 0) {
    return totalDiff;
  }
  const validDiff = a.validFrom.localeCompare(b.validFrom);
  if (validDiff !== 0) {
    return validDiff;
  }
  return a.chainName.localeCompare(b.chainName, "da-DK");
}

function matchesSearchQuery(offer: OfferDto, tokens: readonly string[]): boolean {
  if (tokens.length === 0) {
    return true;
  }
  const haystack = [
    offer.productName ?? "",
    offer.brand ?? "",
    offer.categoryName ?? "",
    offer.title,
    offer.description ?? "",
    offer.chainName,
  ]
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

export class OffersService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly priceHistoryService: PriceHistoryService;
  private readonly nextWeekWarningService: NextWeekWarningService;

  constructor(options: {
    db: AppDatabase;
    clock: Clock;
    priceHistoryService?: PriceHistoryService;
    nextWeekWarningService?: NextWeekWarningService;
  }) {
    this.db = options.db;
    this.clock = options.clock;
    this.priceHistoryService =
      options.priceHistoryService ??
      new PriceHistoryService({ db: options.db, clock: options.clock });
    this.nextWeekWarningService =
      options.nextWeekWarningService ??
      new NextWeekWarningService({ db: options.db, clock: options.clock });
  }

  queryOffers(params: QueryOffersParams): OffersResponse {
    const now = this.clock();
    const nowIso = now.toISOString();
    const offerWindow = parseWindow(params.window);
    const { mode: sortMode, explicit: sortExplicit } = parseSort(params.sort);
    const goodOffersOnly = params.goodOffersOnly === "true";

    let activeChainIds: string[] | undefined;
    // Explicit empty chainIds="" means user deselected all chains -> return empty result
    if (params.chainIdsParam !== undefined) {
      const ids = params.chainIdsParam
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length === 0) {
        return {
          groups: [],
          offers: [],
          meta: {
            window: offerWindow,
            sort: sortMode,
            goodOffersOnly,
            totalGroups: 0,
            totalOffers: 0,
          },
        };
      }
      activeChainIds = ids;
    }

    const conditions = [];

    if (offerWindow === "current") {
      conditions.push(lte(offers.validFrom, nowIso));
      conditions.push(gte(offers.validTo, nowIso));
    } else if (offerWindow === "upcoming") {
      conditions.push(gt(offers.validFrom, nowIso));
    }

    if (params.includeNonFood === "false") {
      conditions.push(eq(offers.isNonFood, false));
    }

    if (activeChainIds !== undefined && activeChainIds.length > 0) {
      conditions.push(inArray(offers.chainId, activeChainIds));
    }

    if (params.categoryId && params.categoryId.trim().length > 0) {
      conditions.push(eq(offers.categoryId, params.categoryId.trim()));
    }

    const baseQuery = this.db.db
      .select({
        offer: offers,
        chain: chains,
        circular: circulars,
        product: products,
        category: categories,
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .innerJoin(circulars, eq(offers.circularId, circulars.id))
      .leftJoin(products, eq(offers.productId, products.id))
      .leftJoin(categories, eq(offers.categoryId, categories.id));

    const rows = (
      conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery
    )
      .orderBy(asc(offers.title), asc(offers.totalPrice))
      .all();

    const searchTokens = (params.q ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const mappedRows: Array<{
      dto: OfferDto;
      categorySortOrder: number;
    }> = [];

    for (const row of rows) {
      const dto: OfferDto = {
        id: row.offer.id,
        chainId: row.chain.id,
        chainName: row.chain.name,
        chainColor: row.chain.color,
        circularId: row.circular.id,
        circularLabel: row.circular.label,
        externalId: row.offer.externalId,
        title: row.offer.title,
        description: row.offer.description,
        totalPrice: row.offer.totalPrice,
        prePrice: row.offer.prePrice,
        currency: row.offer.currency,
        imageUrl: row.offer.imageUrl,
        validFrom: row.offer.validFrom,
        validTo: row.offer.validTo,
        isNonFood: row.offer.isNonFood,
        isUpcoming: row.offer.validFrom > nowIso,
        isExpired: row.offer.validTo < nowIso,
        productId: row.offer.productId,
        productName: row.product?.name ?? null,
        brand: row.offer.brand ?? row.product?.brand ?? null,
        categoryId: row.offer.categoryId ?? row.product?.categoryId ?? null,
        categoryName: row.category?.name ?? null,
        unitPriceMin: row.offer.unitPriceMin,
        unitPriceMax: row.offer.unitPriceMax,
        standardUnit: (row.offer.standardUnit as StandardUnit | null) ?? null,
        minBuyQuantity: row.offer.minBuyQuantity,
        packSizeDisplay: row.offer.packSizeDisplay,
      };

      if (matchesSearchQuery(dto, searchTokens)) {
        mappedRows.push({
          dto,
          categorySortOrder: row.category?.sortOrder ?? 999,
        });
      }
    }

    const verdictsByOfferId = this.priceHistoryService.computeVerdictsForOffers(
      mappedRows.map((row) => ({
        id: row.dto.id,
        productId: row.dto.productId,
        unitPriceMin: row.dto.unitPriceMin,
        unitPriceMax: row.dto.unitPriceMax,
        standardUnit: row.dto.standardUnit,
      })),
    );

    const warningsByOfferId = this.nextWeekWarningService.computeWarningsForOffers(
      mappedRows.map((r) => r.dto),
      {
        activeChainIds,
        includeNonFood: params.includeNonFood !== "false",
        now,
      },
    );

    for (const row of mappedRows) {
      row.dto.priceVerdict = verdictsByOfferId.get(row.dto.id) ?? null;
      row.dto.nextWeekWarning = warningsByOfferId.get(row.dto.id) ?? null;
    }

    const filteredRows = goodOffersOnly
      ? mappedRows.filter((row) => isGoodPriceVerdict(row.dto.priceVerdict))
      : mappedRows;
    // Group into canonical Product cards across active Chains
    const groupsByProductId = new Map<
      string,
      {
        productId: string;
        productName: string;
        brand: string | null;
        categoryId: string;
        categoryName: string;
        categorySortOrder: number;
        items: OfferDto[];
      }
    >();

    for (const { dto, categorySortOrder } of filteredRows) {
      const groupKey = dto.productId ?? `offer:${dto.id}`;
      const existing = groupsByProductId.get(groupKey);
      if (existing) {
        existing.items.push(dto);
      } else {
        groupsByProductId.set(groupKey, {
          productId: groupKey,
          productName: dto.productName ?? dto.title,
          brand: dto.brand,
          categoryId: dto.categoryId ?? "kolonial-og-konserves",
          categoryName: dto.categoryName ?? "Kolonial & konserves",
          categorySortOrder,
          items: [dto],
        });
      }
    }

    const groups: ProductOfferGroupDto[] = [];
    for (const group of groupsByProductId.values()) {
      const sortedItems = [...group.items].sort(compareOffersForBest);
      const bestOffer = sortedItems[0];
      if (!bestOffer) {
        continue;
      }
      const distinctChains = new Set(sortedItems.map((o) => o.chainId));
      groups.push({
        productId: group.productId,
        productName: group.productName,
        brand: group.brand,
        categoryId: group.categoryId,
        categoryName: group.categoryName,
        categorySortOrder: group.categorySortOrder,
        bestOffer,
        alternativeOffers: sortedItems.slice(1),
        offerCount: sortedItems.length,
        chainCount: distinctChains.size,
        priceVerdict: bestOffer.priceVerdict ?? null,
        nextWeekWarning: bestOffer.nextWeekWarning ?? null,
      });
    }

    groups.sort((a, b) => {
      if (sortMode === "price_verdict") {
        const pctDiff = compareNullableAsc(
          a.priceVerdict?.deltaPercent ?? null,
          b.priceVerdict?.deltaPercent ?? null,
        );
        if (pctDiff !== 0) {
          return pctDiff;
        }
        const absDiff = compareNullableAsc(
          a.priceVerdict?.deltaAbsolute ?? null,
          b.priceVerdict?.deltaAbsolute ?? null,
        );
        if (absDiff !== 0) {
          return absDiff;
        }
        const unitDiff = compareNullableAsc(
          a.bestOffer.unitPriceMin,
          b.bestOffer.unitPriceMin,
        );
        if (unitDiff !== 0) {
          return unitDiff;
        }
        const totalDiff = a.bestOffer.totalPrice - b.bestOffer.totalPrice;
        if (totalDiff !== 0) {
          return totalDiff;
        }
        return a.productName.localeCompare(b.productName, "da-DK");
      }

      if (sortMode === "unit_price") {
        const diff = compareNullableAsc(
          a.bestOffer.unitPriceMin,
          b.bestOffer.unitPriceMin,
        );
        if (diff !== 0) {
          return diff;
        }
        const maxDiff = compareNullableAsc(
          a.bestOffer.unitPriceMax,
          b.bestOffer.unitPriceMax,
        );
        if (maxDiff !== 0) {
          return maxDiff;
        }
        const totalDiff = a.bestOffer.totalPrice - b.bestOffer.totalPrice;
        if (totalDiff !== 0) {
          return totalDiff;
        }
        return a.productName.localeCompare(b.productName, "da-DK");
      }

      if (sortMode === "total_price") {
        const totalDiff = a.bestOffer.totalPrice - b.bestOffer.totalPrice;
        if (totalDiff !== 0) {
          return totalDiff;
        }
        const unitDiff = compareNullableAsc(
          a.bestOffer.unitPriceMin,
          b.bestOffer.unitPriceMin,
        );
        if (unitDiff !== 0) {
          return unitDiff;
        }
        return a.productName.localeCompare(b.productName, "da-DK");
      }

      // Default: "category"
      const catDiff = a.categorySortOrder - b.categorySortOrder;
      if (catDiff !== 0) {
        return catDiff;
      }
      const unitDiff = compareNullableAsc(
        a.bestOffer.unitPriceMin,
        b.bestOffer.unitPriceMin,
      );
      if (unitDiff !== 0) {
        return unitDiff;
      }
      const totalDiff = a.bestOffer.totalPrice - b.bestOffer.totalPrice;
      if (totalDiff !== 0) {
        return totalDiff;
      }
      return a.productName.localeCompare(b.productName, "da-DK");
    });

    const flatOffers = filteredRows.map((r) => r.dto);
    if (sortExplicit) {
      flatOffers.sort((a, b) => {
        if (sortMode === "price_verdict") {
          const pctDiff = compareNullableAsc(
            a.priceVerdict?.deltaPercent ?? null,
            b.priceVerdict?.deltaPercent ?? null,
          );
          if (pctDiff !== 0) {
            return pctDiff;
          }
          const absDiff = compareNullableAsc(
            a.priceVerdict?.deltaAbsolute ?? null,
            b.priceVerdict?.deltaAbsolute ?? null,
          );
          return absDiff !== 0 ? absDiff : compareOffersForBest(a, b);
        }
        if (sortMode === "unit_price") {
          return compareOffersForBest(a, b);
        }
        if (sortMode === "total_price") {
          const totalDiff = a.totalPrice - b.totalPrice;
          return totalDiff !== 0 ? totalDiff : compareOffersForBest(a, b);
        }
        const catA =
          filteredRows.find((r) => r.dto.id === a.id)?.categorySortOrder ?? 999;
        const catB =
          filteredRows.find((r) => r.dto.id === b.id)?.categorySortOrder ?? 999;
        return catA !== catB ? catA - catB : compareOffersForBest(a, b);
      });
    }

    return {
      groups,
      offers: flatOffers,
      meta: {
        window: offerWindow,
        sort: sortMode,
        goodOffersOnly,
        totalGroups: groups.length,
        totalOffers: flatOffers.length,
      },
    };
  }
}
