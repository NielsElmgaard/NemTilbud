import { and, asc, eq, gt, gte, inArray, lte } from "drizzle-orm";
import {
  buildProductOfferGroups,
  filterAndSortProductGroups,
} from "../../shared/offer-filtering.js";
import type {
  OfferDto,
  OfferSortMode,
  OffersResponse,
  OfferWindow,
  StandardUnit,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/database.js";
import {
  categories,
  chains,
  circulars,
  offerProducts,
  offers,
  products,
} from "../db/schema.js";
import { PriceHistoryService } from "../history/price-history-service.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { NextWeekWarningService } from "../warnings/next-week-warning-service.js";
import {
  memberPricingSelection,
  toMemberPricingDto,
} from "./member-pricing-dto.js";

export interface QueryOffersParams {
  window?: OfferWindow;
  /** `undefined` = all Chains; `[]` = user explicitly deselected all Chains */
  chainIds?: readonly string[];
  categoryId?: string;
  q?: string;
  includeNonFood?: boolean;
  goodOffersOnly?: boolean;
  sort?: OfferSortMode;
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

  async queryOffers(params: QueryOffersParams): Promise<OffersResponse> {
    const now = this.clock();
    const nowIso = now.toISOString();
    const offerWindow: OfferWindow = params.window ?? "current";
    const sortMode: OfferSortMode = params.sort ?? "category";
    const includeNonFood = params.includeNonFood ?? true;
    const goodOffersOnly = params.goodOffersOnly ?? false;
    const activeChainIds = params.chainIds;

    // Explicit empty chainIds=[] means user deselected all chains -> return empty result
    if (activeChainIds !== undefined && activeChainIds.length === 0) {
      return {
        groups: [],
        meta: {
          window: offerWindow,
          sort: sortMode,
          goodOffersOnly,
          totalGroups: 0,
          totalOffers: 0,
        },
      };
    }

    const conditions = [];

    if (offerWindow === "current") {
      conditions.push(lte(offers.validFrom, nowIso));
      conditions.push(gte(offers.validTo, nowIso));
    } else if (offerWindow === "upcoming") {
      conditions.push(gt(offers.validFrom, nowIso));
    }

    if (!includeNonFood) {
      conditions.push(eq(offers.isNonFood, false));
    }

    if (activeChainIds !== undefined && activeChainIds.length > 0) {
      conditions.push(inArray(offers.chainId, [...activeChainIds]));
    }

    const categoryRows = await this.db.db
      .select({
        id: categories.id,
        name: categories.name,
        sortOrder: categories.sortOrder,
      })
      .from(categories)
      .all();
    const categoriesById = new Map(categoryRows.map((c) => [c.id, c]));

    const baseQuery = this.db.db
      .select({
        offer: {
          id: offers.id,
          externalId: offers.externalId,
          title: offers.title,
          description: offers.description,
          totalPrice: offers.totalPrice,
          prePrice: offers.prePrice,
          currency: offers.currency,
          imageUrl: offers.imageUrl,
          validFrom: offers.validFrom,
          validTo: offers.validTo,
          isNonFood: offers.isNonFood,
          productId: offers.productId,
          brand: offers.brand,
          categoryId: offers.categoryId,
          unitPriceMin: offers.unitPriceMin,
          unitPriceMax: offers.unitPriceMax,
          standardUnit: offers.standardUnit,
          minBuyQuantity: offers.minBuyQuantity,
          packSizeDisplay: offers.packSizeDisplay,
          ...memberPricingSelection,
        },
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
        circular: {
          id: circulars.id,
          label: circulars.label,
        },
        product: {
          name: products.name,
          brand: products.brand,
          categoryId: products.categoryId,
        },
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .innerJoin(circulars, eq(offers.circularId, circulars.id))
      .leftJoin(products, eq(offers.productId, products.id));

    const rows = await (
      conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery
    )
      .orderBy(asc(offers.title), asc(offers.totalPrice))
      .all();

    const linkQuery = this.db.db
      .select({
        offerId: offerProducts.offerId,
        productId: offerProducts.productId,
      })
      .from(offerProducts)
      .innerJoin(offers, eq(offerProducts.offerId, offers.id));
    const productIdsByOfferId = new Map<string, string[]>();
    for (const link of await (conditions.length > 0
      ? linkQuery.where(and(...conditions))
      : linkQuery
    )
      .orderBy(asc(offerProducts.offerId), asc(offerProducts.productId))
      .all()) {
      const list = productIdsByOfferId.get(link.offerId);
      if (list) {
        list.push(link.productId);
      } else {
        productIdsByOfferId.set(link.offerId, [link.productId]);
      }
    }

    const mappedRows: Array<{
      offer: OfferDto;
      categorySortOrder: number;
    }> = [];

    for (const row of rows) {
      const resolvedCategoryId =
        row.offer.categoryId ?? row.product?.categoryId ?? null;
      const resolvedCategory = resolvedCategoryId
        ? categoriesById.get(resolvedCategoryId)
        : undefined;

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
        categoryId: resolvedCategoryId,
        categoryName: resolvedCategory?.name ?? null,
        unitPriceMin: row.offer.unitPriceMin,
        unitPriceMax: row.offer.unitPriceMax,
        standardUnit: (row.offer.standardUnit as StandardUnit | null) ?? null,
        minBuyQuantity: row.offer.minBuyQuantity,
        packSizeDisplay: row.offer.packSizeDisplay,
        ...toMemberPricingDto(row.offer),
      };

      mappedRows.push({
        offer: dto,
        categorySortOrder: resolvedCategory?.sortOrder ?? 999,
      });
    }

    const verdictsByOfferId =
      await this.priceHistoryService.computeVerdictsForOffers(
        mappedRows.map((row) => ({
          id: row.offer.id,
          productIds: productIdsByOfferId.get(row.offer.id) ?? [],
          unitPriceMin: row.offer.unitPriceMin,
          unitPriceMax: row.offer.unitPriceMax,
          standardUnit: row.offer.standardUnit,
        })),
      );

    const warningsByOfferId =
      await this.nextWeekWarningService.computeWarningsForOffers(
        mappedRows.map((r) => ({
          ...r.offer,
          productIds: productIdsByOfferId.get(r.offer.id) ?? [],
        })),
        {
          activeChainIds,
          includeNonFood,
          now,
        },
      );

    for (const row of mappedRows) {
      row.offer.priceVerdict = verdictsByOfferId.get(row.offer.id) ?? null;
      row.offer.nextWeekWarning = warningsByOfferId.get(row.offer.id) ?? null;
    }

    const groups = filterAndSortProductGroups(
      buildProductOfferGroups(mappedRows),
      {
        q: params.q,
        categoryId: params.categoryId,
        goodOffersOnly,
        sort: sortMode,
      },
    );

    return {
      groups,
      meta: {
        window: offerWindow,
        sort: sortMode,
        goodOffersOnly,
        totalGroups: groups.length,
        totalOffers: groups.reduce((sum, group) => sum + group.offerCount, 0),
      },
    };
  }
}
