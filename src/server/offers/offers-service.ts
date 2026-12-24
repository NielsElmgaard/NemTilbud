import { and, asc, eq, gt, gte, inArray, lte } from "drizzle-orm";
import {
  buildProductOfferGroups,
  filterAndSortProductGroups,
  resolveOfferSortMode,
} from "../../shared/offer-filtering.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import {
  VARIANT_UNITS,
  type OfferDto,
  type OfferSortMode,
  type OffersResponse,
  type OfferVariantDto,
  type OfferWindow,
  type StandardUnit,
  type VariantUnit,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/database.js";
import {
  linkedProductsColumn,
  parseLinkedProducts,
  primaryLinkedProduct,
  soleLinkedProduct,
} from "../db/offer-product-links.js";
import { categories, chains, circulars, offers } from "../db/schema.js";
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

function isVariantUnit(value: unknown): value is VariantUnit {
  return (VARIANT_UNITS as readonly unknown[]).includes(value);
}

function parseOfferVariantDtos(stored: string | null): OfferVariantDto[] {
  if (!stored) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const result: OfferVariantDto[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.name !== "string") {
      continue;
    }
    const hasSize =
      typeof record.size === "number" &&
      Number.isFinite(record.size) &&
      isVariantUnit(record.unit);
    const imageUrl =
      typeof record.imageUrl === "string" && record.imageUrl.trim().length > 0
        ? record.imageUrl
        : null;
    result.push({
      name: record.name,
      size: hasSize ? (record.size as number) : null,
      unit: hasSize ? (record.unit as VariantUnit) : null,
      imageUrl,
    });
  }
  return result;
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
    const sortMode = resolveOfferSortMode(params.sort, params.q);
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
          brand: offers.brand,
          categoryId: offers.categoryId,
          unitPriceMin: offers.unitPriceMin,
          unitPriceMax: offers.unitPriceMax,
          standardUnit: offers.standardUnit,
          minBuyQuantity: offers.minBuyQuantity,
          packSizeDisplay: offers.packSizeDisplay,
          variantsJson: offers.variantsJson,
          ...memberPricingSelection,
        },
        linkedProductsJson: linkedProductsColumn,
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
        circular: {
          id: circulars.id,
          label: circulars.label,
        },
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .innerJoin(circulars, eq(offers.circularId, circulars.id));

    const rows = await (
      conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery
    )
      .orderBy(asc(offers.title), asc(offers.totalPrice))
      .all();

    const mappedRows: Array<{
      offer: OfferDto;
      /** The Offer's linked Products (ADR-0010). */
      productIds: string[];
      categorySortOrder: number;
    }> = [];

    for (const row of rows) {
      const linkedProducts = parseLinkedProducts(row.linkedProductsJson);
      const primaryProduct = primaryLinkedProduct(linkedProducts);
      const soleProduct = soleLinkedProduct(linkedProducts);
      const resolvedCategoryId =
        row.offer.categoryId ?? primaryProduct?.categoryId ?? null;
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
        products: linkedProducts.map(
          ({ id, name, brand, itemTypeId, itemTypeName, ...link }) => ({
            id,
            name,
            brand,
            itemTypeId,
            itemTypeName,
            ...productUnitPrice(row.offer, link),
          }),
        ),
        brand: row.offer.brand ?? soleProduct?.brand ?? null,
        categoryId: resolvedCategoryId,
        categoryName: resolvedCategory?.name ?? null,
        unitPriceMin: row.offer.unitPriceMin,
        unitPriceMax: row.offer.unitPriceMax,
        standardUnit: (row.offer.standardUnit as StandardUnit | null) ?? null,
        minBuyQuantity: row.offer.minBuyQuantity,
        packSizeDisplay: row.offer.packSizeDisplay,
        variants: parseOfferVariantDtos(row.offer.variantsJson),
        ...toMemberPricingDto(row.offer),
      };

      mappedRows.push({
        offer: dto,
        productIds: linkedProducts.map((p) => p.id),
        categorySortOrder: resolvedCategory?.sortOrder ?? 999,
      });
    }

    const verdictsByOfferId =
      await this.priceHistoryService.computeVerdictsForOffers(
        mappedRows.map((row) => row.offer),
      );

    const warningsByOfferId =
      await this.nextWeekWarningService.computeWarningsForOffers(
        mappedRows.map(({ offer }) => ({
          ...offer,
          products: offer.products.map((p) => ({
            id: p.id,
            unitPriceMin: p.unitPriceMin ?? null,
          })),
        })),
        {
          activeChainIds,
          includeNonFood,
          now,
        },
      );

    for (const row of mappedRows) {
      const verdicts = verdictsByOfferId.get(row.offer.id);
      row.offer.priceVerdict = verdicts?.best ?? null;
      for (const product of row.offer.products) {
        product.priceVerdict = verdicts?.byProductId.get(product.id) ?? null;
      }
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
