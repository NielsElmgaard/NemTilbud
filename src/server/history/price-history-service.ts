import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { deduplicateSameChainOffers } from "../../shared/offer-deduplication.js";
import { productUnitPrice, type UnitPriceValues } from "../../shared/product-unit-price.js";
import type {
  PriceVerdictDto,
  PriceVerdictStatus,
  ProductPriceHistoryPointDto,
  ProductPriceHistoryResponse,
  StandardUnit,
} from "../../shared/types.js";
import { type AppDatabase, queryInChunks } from "../db/database.js";
import {
  linkedProductIdsColumn,
  parseLinkedProductIds,
} from "../db/offer-product-links.js";
import {
  categories,
  chains,
  circulars,
  offerProducts,
  offers,
  products,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";

export const MINIMUM_HISTORY_DATA_POINTS = 3;

function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function getRolling12MonthWindow(now: Date): {
  windowStartIso: string;
  windowEndIso: string;
} {
  const start = new Date(now.getTime());
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  return {
    windowStartIso: start.toISOString(),
    windowEndIso: now.toISOString(),
  };
}

export function computeEffectiveUnitPrice(
  unitPriceMin: number | null,
  unitPriceMax: number | null,
): number | null {
  if (
    unitPriceMin === null ||
    !Number.isFinite(unitPriceMin) ||
    unitPriceMin <= 0
  ) {
    return null;
  }
  if (
    unitPriceMax !== null &&
    Number.isFinite(unitPriceMax) &&
    unitPriceMax > unitPriceMin
  ) {
    return roundToDecimals((unitPriceMin + unitPriceMax) / 2, 2);
  }
  return roundToDecimals(unitPriceMin, 2);
}

interface UnitPriceStats {
  median: number;
  min: number;
  max: number;
  count: number;
}

function computeUnitPriceStats(values: readonly number[]): UnitPriceStats | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min === undefined || max === undefined) {
    return null;
  }
  const mid = Math.floor(sorted.length / 2);
  let rawMedian: number;
  if (sorted.length % 2 === 1) {
    rawMedian = sorted[mid] ?? min;
  } else {
    const low = sorted[mid - 1] ?? min;
    const high = sorted[mid] ?? max;
    rawMedian = (low + high) / 2;
  }
  return {
    median: roundToDecimals(rawMedian, 2),
    min: roundToDecimals(min, 2),
    max: roundToDecimals(max, 2),
    count: sorted.length,
  };
}

function classifyVerdictStatus(rawDeltaPercent: number): PriceVerdictStatus {
  if (rawDeltaPercent <= -15) {
    return "great";
  }
  if (rawDeltaPercent < 0) {
    return "good";
  }
  if (rawDeltaPercent <= 5) {
    return "average";
  }
  return "high";
}

export function buildPriceVerdict(params: {
  currentUnitPrice: number | null;
  standardUnit: StandardUnit | null;
  historicalUnitPrices: readonly number[];
}): PriceVerdictDto {
  const { currentUnitPrice, standardUnit, historicalUnitPrices } = params;
  const stats = computeUnitPriceStats(historicalUnitPrices);
  const dataPointCount = stats?.count ?? 0;

  if (
    currentUnitPrice === null ||
    standardUnit === null ||
    stats === null ||
    dataPointCount < MINIMUM_HISTORY_DATA_POINTS ||
    stats.median <= 0
  ) {
    return {
      status: "insufficient_history",
      standardUnit,
      currentUnitPrice,
      medianUnitPrice: null,
      minUnitPrice: null,
      maxUnitPrice: null,
      deltaAbsolute: null,
      deltaPercent: null,
      dataPointCount,
      minimumDataPoints: MINIMUM_HISTORY_DATA_POINTS,
    };
  }

  const rawDeltaAbsolute = currentUnitPrice - stats.median;
  const rawDeltaPercent = (rawDeltaAbsolute / stats.median) * 100;
  // Guard tiny floating-point jitter near exact median
  const effectivePercent = Math.abs(rawDeltaAbsolute) < 1e-9 ? 0 : rawDeltaPercent;

  return {
    status: classifyVerdictStatus(effectivePercent),
    standardUnit,
    currentUnitPrice,
    medianUnitPrice: stats.median,
    minUnitPrice: stats.min,
    maxUnitPrice: stats.max,
    deltaAbsolute: roundToDecimals(rawDeltaAbsolute, 2),
    deltaPercent: roundToDecimals(effectivePercent, 1),
    dataPointCount,
    minimumDataPoints: MINIMUM_HISTORY_DATA_POINTS,
  };
}

export function isGoodPriceVerdict(
  verdict: PriceVerdictDto | null | undefined,
): boolean {
  return verdict?.status === "great" || verdict?.status === "good";
}

const VERDICT_STATUS_RANK: Record<PriceVerdictStatus, number> = {
  great: 0,
  good: 1,
  average: 2,
  high: 3,
  insufficient_history: 4,
};

/**
 * The best of an Offer's per-Product verdicts (ADR-0010): the best status,
 * then the lowest delta, then the most history.
 */
function pickBestPriceVerdict(
  verdicts: readonly PriceVerdictDto[],
): PriceVerdictDto | undefined {
  let best: PriceVerdictDto | undefined;
  for (const verdict of verdicts) {
    if (best === undefined || compareVerdicts(verdict, best) < 0) {
      best = verdict;
    }
  }
  return best;
}

function compareVerdicts(a: PriceVerdictDto, b: PriceVerdictDto): number {
  const rankDiff = VERDICT_STATUS_RANK[a.status] - VERDICT_STATUS_RANK[b.status];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  // A verdict without a delta sorts after one with a delta.
  if (a.deltaPercent !== b.deltaPercent) {
    if (a.deltaPercent === null) {
      return 1;
    }
    if (b.deltaPercent === null) {
      return -1;
    }
    return a.deltaPercent - b.deltaPercent;
  }
  return b.dataPointCount - a.dataPointCount;
}

export interface OfferVerdictInput extends UnitPriceValues {
  id: string;
  /**
   * The Offer's linked Products (ADR-0010). One without a Unit Price of its
   * own is compared by the Offer's (ADR-0012).
   */
  products: ReadonlyArray<{ id: string } & Partial<UnitPriceValues>>;
  standardUnit: StandardUnit | null;
}

/**
 * An Offer's Price Verdict and, per linked Product, the verdict against that
 * Product's own history (ADR-0010).
 */
export interface OfferPriceVerdicts {
  /** The best of the per-Product verdicts. */
  best: PriceVerdictDto;
  byProductId: ReadonlyMap<string, PriceVerdictDto>;
}

export class PriceHistoryService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;

  constructor(options: { db: AppDatabase; clock: Clock }) {
    this.db = options.db;
    this.clock = options.clock;
  }

  async computeVerdictsForOffers(
    targetOffers: readonly OfferVerdictInput[],
  ): Promise<Map<string, OfferPriceVerdicts>> {
    const result = new Map<string, OfferPriceVerdicts>();
    if (targetOffers.length === 0) {
      return result;
    }

    const now = this.clock();
    const { windowStartIso, windowEndIso } = getRolling12MonthWindow(now);

    const productIds = Array.from(
      new Set(targetOffers.flatMap((o) => o.products.map((p) => p.id))),
    );

    // Map key: `${productId}::${standardUnit}` -> deduplicated rolling 12-month unit prices
    const historyByProductAndUnit = new Map<string, number[]>();

    if (productIds.length > 0) {
      const historicalRows = await queryInChunks(productIds, (chunk) =>
        this.db.db
          .select({
            link: offerProducts,
            productIdsJson: linkedProductIdsColumn,
            id: offers.id,
            chainId: offers.chainId,
            totalPrice: offers.totalPrice,
            unitPriceMin: offers.unitPriceMin,
            unitPriceMax: offers.unitPriceMax,
            standardUnit: offers.standardUnit,
            packSizeDisplay: offers.packSizeDisplay,
            minBuyQuantity: offers.minBuyQuantity,
            validFrom: offers.validFrom,
            validTo: offers.validTo,
            imageUrl: offers.imageUrl,
            description: offers.description,
          })
          .from(offerProducts)
          .innerJoin(offers, eq(offerProducts.offerId, offers.id))
          .where(
            and(
              inArray(offerProducts.productId, chunk),
              isNotNull(offers.unitPriceMin),
              isNotNull(offers.standardUnit),
              lte(offers.validFrom, windowEndIso),
              gte(offers.validTo, windowStartIso),
            ),
          )
          .all(),
      );

      const rowsByProductId = new Map<
        string,
        Array<
          Omit<(typeof historicalRows)[number], "productIdsJson" | "link"> & {
            unitPrice: number;
            productIds: string[];
          }
        >
      >();
      for (const { productIdsJson, link, ...row } of historicalRows) {
        const values = productUnitPrice(row, link);
        const unitPrice = computeEffectiveUnitPrice(
          values.unitPriceMin,
          values.unitPriceMax,
        );
        if (unitPrice === null || !row.standardUnit) {
          continue;
        }
        // The row keeps the Offer's values, which deduplication compares.
        const point = {
          ...row,
          unitPrice,
          productIds: parseLinkedProductIds(productIdsJson),
        };
        const list = rowsByProductId.get(link.productId);
        if (list) {
          list.push(point);
        } else {
          rowsByProductId.set(link.productId, [point]);
        }
      }

      for (const [productId, rows] of rowsByProductId) {
        for (const { representative } of deduplicateSameChainOffers(
          rows,
          (row) => row.productIds,
        )) {
          const bucketKey = `${productId}::${representative.standardUnit}`;
          const list = historyByProductAndUnit.get(bucketKey);
          if (list) {
            list.push(representative.unitPrice);
          } else {
            historyByProductAndUnit.set(bucketKey, [representative.unitPrice]);
          }
        }
      }
    }

    for (const offer of targetOffers) {
      const verdictFor = (
        current: UnitPriceValues,
        historicalUnitPrices: readonly number[],
      ) =>
        buildPriceVerdict({
          currentUnitPrice: computeEffectiveUnitPrice(
            current.unitPriceMin,
            current.unitPriceMax,
          ),
          standardUnit: offer.standardUnit,
          historicalUnitPrices,
        });
      const byProductId = new Map(
        offer.products.map((product) => [
          product.id,
          verdictFor(
            productUnitPrice(offer, product),
            offer.standardUnit
              ? (historyByProductAndUnit.get(
                  `${product.id}::${offer.standardUnit}`,
                ) ?? [])
              : [],
          ),
        ]),
      );

      result.set(offer.id, {
        best: pickBestPriceVerdict([...byProductId.values()]) ?? verdictFor(offer, []),
        byProductId,
      });
    }

    return result;
  }

  async getProductHistory(
    productId: string,
  ): Promise<ProductPriceHistoryResponse | null> {
    const productRow = await this.db.db
      .select({
        product: products,
        category: categories,
      })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.id, productId))
      .get();

    if (!productRow) {
      return null;
    }

    const now = this.clock();
    const { windowStartIso, windowEndIso } = getRolling12MonthWindow(now);

    const rows = await this.db.db
      .select({
        offer: offers,
        link: offerProducts,
        productIdsJson: linkedProductIdsColumn,
        chain: chains,
        circular: circulars,
      })
      .from(offerProducts)
      .innerJoin(offers, eq(offerProducts.offerId, offers.id))
      .innerJoin(chains, eq(offers.chainId, chains.id))
      .innerJoin(circulars, eq(offers.circularId, circulars.id))
      .where(
        and(
          eq(offerProducts.productId, productId),
          isNotNull(offers.unitPriceMin),
          isNotNull(offers.standardUnit),
          lte(offers.validFrom, windowEndIso),
        ),
      )
      .orderBy(asc(offers.validFrom), asc(chains.name), asc(offers.id))
      .all();

    const seenOfferKeys = new Set<string>();
    const validCandidates: Array<
      (typeof rows)[number]["offer"] & {
        chain: (typeof rows)[number]["chain"];
        circular: (typeof rows)[number]["circular"];
        /** The Product's Unit Price and pack size in the Offer. */
        values: UnitPriceValues & { unitPriceMin: number };
        unitPrice: number;
        resolvedUnit: StandardUnit;
        productIds: string[];
      }
    > = [];

    for (const row of rows) {
      const dedupKey = `${row.offer.chainId}:${row.offer.circularId}:${row.offer.externalId}`;
      if (seenOfferKeys.has(dedupKey)) {
        continue;
      }
      seenOfferKeys.add(dedupKey);

      const values = productUnitPrice(row.offer, row.link);
      const unitPrice = computeEffectiveUnitPrice(
        values.unitPriceMin,
        values.unitPriceMax,
      );
      const standardUnit = row.offer.standardUnit as StandardUnit | null;
      if (unitPrice === null || standardUnit === null || values.unitPriceMin === null) {
        continue;
      }

      validCandidates.push({
        // The Offer's own values, which deduplication compares.
        ...row.offer,
        chain: row.chain,
        circular: row.circular,
        values: { ...values, unitPriceMin: values.unitPriceMin },
        unitPrice,
        resolvedUnit: standardUnit,
        productIds: parseLinkedProductIds(row.productIdsJson),
      });
    }

    const deduplicatedPoints = deduplicateSameChainOffers(
      validCandidates,
      (candidate) => candidate.productIds,
    )
      .map((cluster) => cluster.representative)
      .sort((a, b) => {
        const validDiff = a.validFrom.localeCompare(b.validFrom);
        if (validDiff !== 0) {
          return validDiff;
        }
        const chainDiff = a.chain.name.localeCompare(b.chain.name);
        if (chainDiff !== 0) {
          return chainDiff;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });

    const allPoints: ProductPriceHistoryPointDto[] = deduplicatedPoints.map(
      (offer) => ({
        offerId: offer.id,
        chainId: offer.chain.id,
        chainName: offer.chain.name,
        chainColor: offer.chain.color,
        circularId: offer.circular.id,
        circularLabel: offer.circular.label,
        title: offer.title,
        totalPrice: offer.totalPrice,
        unitPrice: offer.unitPrice,
        unitPriceMin: offer.values.unitPriceMin,
        unitPriceMax: offer.values.unitPriceMax,
        standardUnit: offer.resolvedUnit,
        packSizeDisplay: offer.values.packSizeDisplay,
        minBuyQuantity: offer.minBuyQuantity,
        validFrom: offer.validFrom,
        validTo: offer.validTo,
        isUpcoming: offer.validFrom > windowEndIso,
        isExpired: offer.validTo < windowEndIso,
        withinRolling12Months: offer.validTo >= windowStartIso,
      }),
    );

    // Determine primary StandardUnit among rolling 12-month points (fallback to all points)
    const rollingPoints = allPoints.filter((p) => p.withinRolling12Months);
    const unitSource = rollingPoints.length > 0 ? rollingPoints : allPoints;
    const primaryUnit = selectPrimaryStandardUnit(unitSource);

    const rollingMatchingPrices = primaryUnit
      ? rollingPoints
          .filter((p) => p.standardUnit === primaryUnit)
          .map((p) => p.unitPrice)
      : [];

    const stats = computeUnitPriceStats(rollingMatchingPrices);
    const dataPointCount = stats?.count ?? 0;

    return {
      productId: productRow.product.id,
      productName: productRow.product.name,
      brand: productRow.product.brand,
      categoryId: productRow.category.id,
      categoryName: productRow.category.name,
      summary: {
        standardUnit: primaryUnit,
        medianUnitPrice: stats?.median ?? null,
        minUnitPrice: stats?.min ?? null,
        maxUnitPrice: stats?.max ?? null,
        dataPointCount,
        minimumDataPoints: MINIMUM_HISTORY_DATA_POINTS,
        hasSufficientHistory: dataPointCount >= MINIMUM_HISTORY_DATA_POINTS,
        windowStart: windowStartIso,
        windowEnd: windowEndIso,
      },
      points: allPoints,
    };
  }
}

function selectPrimaryStandardUnit(
  points: readonly ProductPriceHistoryPointDto[],
): StandardUnit | null {
  if (points.length === 0) {
    return null;
  }
  const counts = new Map<StandardUnit, { count: number; latestValidFrom: string }>();
  for (const point of points) {
    const existing = counts.get(point.standardUnit);
    if (existing) {
      existing.count += 1;
      if (point.validFrom > existing.latestValidFrom) {
        existing.latestValidFrom = point.validFrom;
      }
    } else {
      counts.set(point.standardUnit, {
        count: 1,
        latestValidFrom: point.validFrom,
      });
    }
  }

  let bestUnit: StandardUnit | null = null;
  let bestCount = -1;
  let bestLatest = "";
  for (const [unit, info] of counts.entries()) {
    if (
      info.count > bestCount ||
      (info.count === bestCount && info.latestValidFrom > bestLatest)
    ) {
      bestUnit = unit;
      bestCount = info.count;
      bestLatest = info.latestValidFrom;
    }
  }
  return bestUnit;
}
