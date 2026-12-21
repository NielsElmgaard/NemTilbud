import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";
import type {
  NextWeekWarningDto,
  NextWeekWarningKind,
  StandardUnit,
} from "../../shared/types.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import type { AppDatabase } from "../db/database.js";
import {
  type LinkedProduct,
  linkedProductsColumn,
  parseLinkedProducts,
  primaryLinkedProduct,
} from "../db/offer-product-links.js";
import { chains, offers } from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";

const STRICT_LOWER_EPSILON = 0.005;

export interface WarningTargetOffer {
  id: string;
  /**
   * The Offer's linked Products (ADR-0010), each with the Unit Price that
   * applies to it: see `productUnitPrice`.
   */
  products: ReadonlyArray<{ id: string; unitPriceMin: number | null }>;
  categoryId: string | null;
  unitPriceMin: number | null;
  standardUnit: StandardUnit | null;
  isUpcoming?: boolean;
  isExpired?: boolean;
}

export interface ComputeNextWeekWarningsOptions {
  activeChainIds?: readonly string[];
  includeNonFood?: boolean;
  now?: Date;
}

interface UpcomingOfferCandidate {
  id: string;
  title: string;
  products: readonly LinkedProduct[];
  brand: string | null;
  categoryId: string | null;
  chainId: string;
  chainName: string;
  chainColor: string;
  validFrom: string;
  validTo: string;
  totalPrice: number;
  unitPriceMin: number;
  unitPriceMax: number | null;
  standardUnit: StandardUnit;
  packSizeDisplay: string | null;
  minBuyQuantity: number;
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundTo1(value: number): number {
  return Math.round(value * 10) / 10;
}

function compareUpcomingCandidates(
  a: UpcomingOfferCandidate,
  b: UpcomingOfferCandidate,
): number {
  const minDiff = a.unitPriceMin - b.unitPriceMin;
  if (Math.abs(minDiff) >= 0.0001) {
    return minDiff;
  }
  const maxA = a.unitPriceMax ?? a.unitPriceMin;
  const maxB = b.unitPriceMax ?? b.unitPriceMin;
  const maxDiff = maxA - maxB;
  if (Math.abs(maxDiff) >= 0.0001) {
    return maxDiff;
  }
  const validDiff = a.validFrom.localeCompare(b.validFrom);
  if (validDiff !== 0) {
    return validDiff;
  }
  const totalDiff = a.totalPrice - b.totalPrice;
  if (Math.abs(totalDiff) >= 0.0001) {
    return totalDiff;
  }
  return a.chainName.localeCompare(b.chainName, "da-DK");
}

/** The upcoming Offer with the Unit Price that applies to one of its Products. */
function candidateForProduct(
  candidate: UpcomingOfferCandidate,
  product: LinkedProduct,
): UpcomingOfferCandidate {
  const own = productUnitPrice(candidate, product);
  return {
    ...candidate,
    ...own,
    unitPriceMin: own.unitPriceMin ?? candidate.unitPriceMin,
  };
}

/**
 * The upcoming Offer's Product a warning names: the one it shares with the
 * target for a Product warning, else its first.
 */
function buildWarningDto(
  kind: NextWeekWarningKind,
  candidate: UpcomingOfferCandidate,
  currentUnitPrice: number,
  sharedProductId?: string,
): NextWeekWarningDto {
  const namedProduct =
    candidate.products.find((p) => p.id === sharedProductId) ??
    primaryLinkedProduct(candidate.products);
  const savingsPerUnit = roundTo2(currentUnitPrice - candidate.unitPriceMin);
  const savingsPercent =
    currentUnitPrice > 0
      ? roundTo1(((currentUnitPrice - candidate.unitPriceMin) / currentUnitPrice) * 100)
      : 0;

  return {
    kind,
    upcomingOfferId: candidate.id,
    upcomingTitle: candidate.title,
    upcomingProductId: namedProduct?.id ?? null,
    upcomingProductName: namedProduct?.name ?? null,
    upcomingBrand: candidate.brand,
    upcomingChainId: candidate.chainId,
    upcomingChainName: candidate.chainName,
    upcomingChainColor: candidate.chainColor,
    upcomingValidFrom: candidate.validFrom,
    upcomingValidTo: candidate.validTo,
    upcomingTotalPrice: candidate.totalPrice,
    upcomingUnitPriceMin: candidate.unitPriceMin,
    upcomingUnitPriceMax: candidate.unitPriceMax,
    upcomingStandardUnit: candidate.standardUnit,
    upcomingPackSizeDisplay: candidate.packSizeDisplay,
    upcomingMinBuyQuantity: candidate.minBuyQuantity,
    savingsPerUnit,
    savingsPercent,
  };
}

export class NextWeekWarningService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;

  constructor(options: { db: AppDatabase; clock: Clock }) {
    this.db = options.db;
    this.clock = options.clock;
  }

  async computeWarningsForOffers(
    targets: readonly WarningTargetOffer[],
    options: ComputeNextWeekWarningsOptions = {},
  ): Promise<Map<string, NextWeekWarningDto | null>> {
    const result = new Map<string, NextWeekWarningDto | null>();
    if (targets.length === 0) {
      return result;
    }

    if (
      options.activeChainIds !== undefined &&
      options.activeChainIds.length === 0
    ) {
      for (const target of targets) {
        result.set(target.id, null);
      }
      return result;
    }

    const eligibleTargets = targets.filter(
      (t) =>
        !t.isUpcoming &&
        !t.isExpired &&
        t.unitPriceMin !== null &&
        t.standardUnit !== null,
    );

    if (eligibleTargets.length === 0) {
      for (const target of targets) {
        result.set(target.id, null);
      }
      return result;
    }

    const nowIso = (options.now ?? this.clock()).toISOString();
    const conditions = [
      gt(offers.validFrom, nowIso),
      isNotNull(offers.unitPriceMin),
      isNotNull(offers.standardUnit),
    ];

    if (
      options.activeChainIds !== undefined &&
      options.activeChainIds.length > 0
    ) {
      conditions.push(inArray(offers.chainId, [...options.activeChainIds]));
    }

    if (options.includeNonFood === false) {
      conditions.push(eq(offers.isNonFood, false));
    }

    const rows = await this.db.db
      .select({
        offer: {
          id: offers.id,
          title: offers.title,
          brand: offers.brand,
          categoryId: offers.categoryId,
          validFrom: offers.validFrom,
          validTo: offers.validTo,
          totalPrice: offers.totalPrice,
          unitPriceMin: offers.unitPriceMin,
          unitPriceMax: offers.unitPriceMax,
          standardUnit: offers.standardUnit,
          packSizeDisplay: offers.packSizeDisplay,
          minBuyQuantity: offers.minBuyQuantity,
        },
        productsJson: linkedProductsColumn,
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .where(and(...conditions))
      .all();

    const candidates: UpcomingOfferCandidate[] = [];
    for (const row of rows) {
      if (row.offer.unitPriceMin === null || row.offer.standardUnit === null) {
        continue;
      }
      const linkedProducts = parseLinkedProducts(row.productsJson);
      const firstProduct = primaryLinkedProduct(linkedProducts);
      candidates.push({
        id: row.offer.id,
        title: row.offer.title,
        products: linkedProducts,
        brand: row.offer.brand ?? firstProduct?.brand ?? null,
        categoryId: row.offer.categoryId ?? firstProduct?.categoryId ?? null,
        chainId: row.chain.id,
        chainName: row.chain.name,
        chainColor: row.chain.color,
        validFrom: row.offer.validFrom,
        validTo: row.offer.validTo,
        totalPrice: row.offer.totalPrice,
        unitPriceMin: row.offer.unitPriceMin,
        unitPriceMax: row.offer.unitPriceMax,
        standardUnit: row.offer.standardUnit as StandardUnit,
        packSizeDisplay: row.offer.packSizeDisplay,
        minBuyQuantity: row.offer.minBuyQuantity,
      });
    }

    candidates.sort(compareUpcomingCandidates);

    const byProductAndUnit = new Map<string, UpcomingOfferCandidate[]>();
    const byCategoryAndUnit = new Map<string, UpcomingOfferCandidate[]>();
    for (const candidate of candidates) {
      for (const product of candidate.products) {
        const productKey = `${product.id}:${candidate.standardUnit}`;
        const list = byProductAndUnit.get(productKey);
        if (list) {
          list.push(candidateForProduct(candidate, product));
        } else {
          byProductAndUnit.set(productKey, [
            candidateForProduct(candidate, product),
          ]);
        }
      }
      if (candidate.categoryId !== null) {
        const categoryKey = `${candidate.categoryId}:${candidate.standardUnit}`;
        const list = byCategoryAndUnit.get(categoryKey);
        if (list) {
          list.push(candidate);
        } else {
          byCategoryAndUnit.set(categoryKey, [candidate]);
        }
      }
    }

    // A Product's own Unit Price can order its Offers differently.
    for (const list of byProductAndUnit.values()) {
      list.sort(compareUpcomingCandidates);
    }

    for (const target of targets) {
      if (
        target.isUpcoming ||
        target.isExpired ||
        target.unitPriceMin === null ||
        target.standardUnit === null
      ) {
        result.set(target.id, null);
        continue;
      }

      const currentUnitPrice = target.unitPriceMin;
      let warning: NextWeekWarningDto | null = null;

      // The cheapest upcoming Offer among those where one of the target's
      // Products gets cheaper than that Product is now.
      let bestProductMatch:
        | {
            candidate: UpcomingOfferCandidate;
            productId: string;
            currentUnitPrice: number;
          }
        | undefined;
      for (const product of target.products) {
        const candidate = byProductAndUnit.get(
          `${product.id}:${target.standardUnit}`,
        )?.[0];
        if (
          candidate &&
          product.unitPriceMin !== null &&
          candidate.unitPriceMin <
            product.unitPriceMin - STRICT_LOWER_EPSILON &&
          (bestProductMatch === undefined ||
            compareUpcomingCandidates(candidate, bestProductMatch.candidate) < 0)
        ) {
          bestProductMatch = {
            candidate,
            productId: product.id,
            currentUnitPrice: product.unitPriceMin,
          };
        }
      }
      if (bestProductMatch) {
        warning = buildWarningDto(
          "product",
          bestProductMatch.candidate,
          bestProductMatch.currentUnitPrice,
          bestProductMatch.productId,
        );
      }

      if (warning === null && target.categoryId !== null) {
        const categoryKey = `${target.categoryId}:${target.standardUnit}`;
        const categoryCandidates = byCategoryAndUnit.get(categoryKey) ?? [];
        const bestCategoryCandidate = categoryCandidates.find(
          (candidate) =>
            candidate.id !== target.id &&
            !candidate.products.some((p) =>
              target.products.some((own) => own.id === p.id),
            ) &&
            candidate.unitPriceMin < currentUnitPrice - STRICT_LOWER_EPSILON,
        );
        if (bestCategoryCandidate) {
          warning = buildWarningDto(
            "category",
            bestCategoryCandidate,
            currentUnitPrice,
          );
        }
      }

      result.set(target.id, warning);
    }

    return result;
  }

  async computeWarningForOffer(
    target: WarningTargetOffer,
    options: ComputeNextWeekWarningsOptions = {},
  ): Promise<NextWeekWarningDto | null> {
    const warnings = await this.computeWarningsForOffers([target], options);
    return warnings.get(target.id) ?? null;
  }
}
