import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";
import type {
  NextWeekWarningDto,
  NextWeekWarningKind,
  StandardUnit,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/database.js";
import { chains, offers, products } from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";

const STRICT_LOWER_EPSILON = 0.005;

export interface WarningTargetOffer {
  id: string;
  productId: string | null;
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
  productId: string | null;
  productName: string | null;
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

function buildWarningDto(
  kind: NextWeekWarningKind,
  candidate: UpcomingOfferCandidate,
  currentUnitPrice: number,
): NextWeekWarningDto {
  const savingsPerUnit = roundTo2(currentUnitPrice - candidate.unitPriceMin);
  const savingsPercent =
    currentUnitPrice > 0
      ? roundTo1(((currentUnitPrice - candidate.unitPriceMin) / currentUnitPrice) * 100)
      : 0;

  return {
    kind,
    upcomingOfferId: candidate.id,
    upcomingTitle: candidate.title,
    upcomingProductId: candidate.productId,
    upcomingProductName: candidate.productName,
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
          productId: offers.productId,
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
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
        product: {
          name: products.name,
          brand: products.brand,
          categoryId: products.categoryId,
        },
      })
      .from(offers)
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .leftJoin(products, eq(offers.productId, products.id))
      .where(and(...conditions))
      .all();

    const candidates: UpcomingOfferCandidate[] = [];
    for (const row of rows) {
      if (row.offer.unitPriceMin === null || row.offer.standardUnit === null) {
        continue;
      }
      candidates.push({
        id: row.offer.id,
        title: row.offer.title,
        productId: row.offer.productId,
        productName: row.product?.name ?? null,
        brand: row.offer.brand ?? row.product?.brand ?? null,
        categoryId: row.offer.categoryId ?? row.product?.categoryId ?? null,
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
      if (candidate.productId !== null) {
        const productKey = `${candidate.productId}:${candidate.standardUnit}`;
        const list = byProductAndUnit.get(productKey);
        if (list) {
          list.push(candidate);
        } else {
          byProductAndUnit.set(productKey, [candidate]);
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

      if (target.productId !== null) {
        const productKey = `${target.productId}:${target.standardUnit}`;
        const bestProductCandidate = byProductAndUnit.get(productKey)?.[0];
        if (
          bestProductCandidate &&
          bestProductCandidate.unitPriceMin <
            currentUnitPrice - STRICT_LOWER_EPSILON
        ) {
          warning = buildWarningDto(
            "product",
            bestProductCandidate,
            currentUnitPrice,
          );
        }
      }

      if (warning === null && target.categoryId !== null) {
        const categoryKey = `${target.categoryId}:${target.standardUnit}`;
        const categoryCandidates = byCategoryAndUnit.get(categoryKey) ?? [];
        const bestCategoryCandidate = categoryCandidates.find(
          (candidate) =>
            candidate.id !== target.id &&
            (target.productId === null ||
              candidate.productId !== target.productId) &&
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
