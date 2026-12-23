import { deduplicateSameChainOffers } from "./offer-deduplication.js";
import {
  evaluateOfferSearchCandidates,
  type OfferSearchMatchTier,
  tokenizeSearchQuery,
} from "./offer-search.js";
import type {
  OfferDto,
  OfferSortMode,
  PriceVerdictDto,
  ProductOfferGroupDto,
} from "./types.js";

export interface GroupableOfferInput {
  offer: OfferDto;
  categorySortOrder: number;
  groupKey?: string;
  productName?: string;
  brand?: string | null;
  categoryId?: string;
  categoryName?: string;
}

const UNMATCHED_OFFER_GROUP_PREFIX = "offer:";
const PRODUCT_SET_GROUP_PREFIX = "products:";

/**
 * The key of the Offer list group an Offer belongs to: the id of its Product
 * when it links to one, a key for its Product set when it links to several
 * (an Alternative Offer, ADR-0010), and an Offer-scoped key when it links to
 * none.
 */
export function offerGroupKey(offer: OfferDto): string {
  const [onlyProduct, ...otherProducts] = offer.products;
  if (!onlyProduct) {
    return `${UNMATCHED_OFFER_GROUP_PREFIX}${offer.id}`;
  }
  if (otherProducts.length === 0) {
    return onlyProduct.id;
  }
  return `${PRODUCT_SET_GROUP_PREFIX}${offer.products
    .map((p) => p.id)
    .sort()
    .join("+")}`;
}

/**
 * True when an Offer list group key (`ProductOfferGroupDto.productId`) names
 * one canonical Product, which has price history and can be corrected or
 * merged. False for an unmatched Offer and for an Alternative Offer's
 * Product set.
 */
export function isProductGroupKey(groupKey: string): boolean {
  return (
    groupKey.length > 0 &&
    !groupKey.startsWith(UNMATCHED_OFFER_GROUP_PREFIX) &&
    !groupKey.startsWith(PRODUCT_SET_GROUP_PREFIX)
  );
}

export interface ClientOfferFilters {
  q?: string;
  categoryId?: string;
  goodOffersOnly?: boolean;
  sort?: OfferSortMode;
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

/** Return true when a Price Verdict indicates a "great" or "good" historical Offer. */
export function isGoodPriceVerdict(
  verdict: PriceVerdictDto | null | undefined,
): boolean {
  return verdict?.status === "great" || verdict?.status === "good";
}

/** Rank competing Offers within a Product group to select the bestOffer first. */
export function compareOffersForBest(a: OfferDto, b: OfferDto): number {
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

const RELEVANCE_TIER_WEIGHT: Record<OfferSearchMatchTier, number> = {
  primary_exact: 100,
  primary_prefix: 85,
  primary_compound_suffix: 70,
  context: 15,
  description: 5,
};

/** Effective default Offer sort mode: "relevance" while searching, "category" otherwise. */
export function defaultOfferSortForQuery(q?: string | null): OfferSortMode {
  return (q?.trim().length ?? 0) > 0 ? "relevance" : "category";
}

/**
 * Resolve the effective Offer sort mode for a query: defaults to
 * `defaultOfferSortForQuery(q)` when omitted, and falls back `"relevance"`
 * to `"category"` when `q` is empty.
 */
export function resolveOfferSortMode(
  sort: OfferSortMode | undefined,
  q?: string | null,
): OfferSortMode {
  const defaultSort = defaultOfferSortForQuery(q);
  const requested = sort ?? defaultSort;
  return requested === "relevance" && defaultSort !== "relevance"
    ? "category"
    : requested;
}

function scoreOfferSearch(
  offer: OfferDto,
  tokens: readonly string[],
): number | null {
  const candidates = evaluateOfferSearchCandidates(offer, tokens);
  if (candidates.length === 0) {
    return null;
  }
  let bestScore = 0;
  for (const tiers of candidates) {
    let candidateScore = 0;
    for (const tier of tiers) {
      candidateScore += RELEVANCE_TIER_WEIGHT[tier];
    }
    if (candidateScore > bestScore) {
      bestScore = candidateScore;
    }
  }
  return bestScore;
}

function compareGroupsBySortMode(
  a: ProductOfferGroupDto,
  b: ProductOfferGroupDto,
  sortMode: OfferSortMode,
  relevanceScores?: ReadonlyMap<string, number>,
): number {
  const tieBreaker = () => {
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
  };

  if (sortMode === "relevance" && relevanceScores) {
    const scoreDiff =
      (relevanceScores.get(b.productId) ?? 0) -
      (relevanceScores.get(a.productId) ?? 0);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }
    return tieBreaker();
  }

  const effectiveSortMode: Exclude<OfferSortMode, "relevance"> =
    sortMode === "relevance" ? "category" : sortMode;

  switch (effectiveSortMode) {
    case "price_verdict": {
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
      return tieBreaker();
    }
    case "unit_price": {
      const minDiff = compareNullableAsc(
        a.bestOffer.unitPriceMin,
        b.bestOffer.unitPriceMin,
      );
      if (minDiff !== 0) {
        return minDiff;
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
      return tieBreaker();
    }
    case "total_price": {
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
      return tieBreaker();
    }
    case "category": {
      const catDiff = a.categorySortOrder - b.categorySortOrder;
      if (catDiff !== 0) {
        return catDiff;
      }
      return tieBreaker();
    }
  }
}

/** Group Offers by Product and compute bestOffer, alternatives, counts, verdict, and warning. */
export function buildProductOfferGroups(
  entries: readonly GroupableOfferInput[],
): ProductOfferGroupDto[] {
  const groupsByProductId = new Map<
    string,
    {
      productId: string;
      productName: string;
      brand: string | null;
      categoryId: string;
      categoryName: string;
      categorySortOrder: number;
      offers: OfferDto[];
    }
  >();

  for (const entry of entries) {
    const dto = entry.offer;
    const groupKey = entry.groupKey ?? offerGroupKey(dto);
    const existing = groupsByProductId.get(groupKey);
    if (existing) {
      existing.offers.push(dto);
    } else {
      groupsByProductId.set(groupKey, {
        productId: groupKey,
        productName:
          entry.productName ??
          (dto.products.length === 1 ? dto.products[0]!.name : dto.title),
        brand: entry.brand !== undefined ? entry.brand : dto.brand,
        categoryId:
          entry.categoryId ?? dto.categoryId ?? "kolonial-og-konserves",
        categoryName:
          entry.categoryName ?? dto.categoryName ?? "Kolonial & konserves",
        categorySortOrder: entry.categorySortOrder,
        offers: [dto],
      });
    }
  }

  const groups: ProductOfferGroupDto[] = [];
  for (const group of groupsByProductId.values()) {
    const deduplicatedOffers = deduplicateSameChainOffers(group.offers, (o) =>
      o.products.map((p) => p.id),
    ).map(
      ({ representative, mergedIds }) => {
        const combinedMerged = Array.from(
          new Set([...(representative.mergedOfferIds ?? []), ...mergedIds]),
        ).filter((id) => id !== representative.id);
        return combinedMerged.length > 0
          ? { ...representative, mergedOfferIds: combinedMerged }
          : representative;
      },
    );
    const sortedOffers = [...deduplicatedOffers].sort(compareOffersForBest);
    const bestOffer = sortedOffers[0];
    if (!bestOffer) {
      continue;
    }
    const distinctChains = new Set(sortedOffers.map((o) => o.chainId));
    groups.push({
      productId: group.productId,
      productName: group.productName,
      brand: group.brand,
      categoryId: group.categoryId,
      categoryName: group.categoryName,
      categorySortOrder: group.categorySortOrder,
      bestOffer,
      alternativeOffers: sortedOffers.slice(1),
      offerCount: sortedOffers.length,
      chainCount: distinctChains.size,
      priceVerdict: bestOffer.priceVerdict ?? null,
      nextWeekWarning: bestOffer.nextWeekWarning ?? null,
    });
  }

  return groups;
}

/** Sort ProductOfferGroupDto[] according to the active OfferSortMode. */
export function sortProductOfferGroups(
  groups: readonly ProductOfferGroupDto[],
  sortMode: OfferSortMode = "category",
  relevanceScores?: ReadonlyMap<string, number>,
): ProductOfferGroupDto[] {
  return [...groups].sort((a, b) =>
    compareGroupsBySortMode(a, b, sortMode, relevanceScores),
  );
}

/**
 * Filter cached Product Offer groups by q, categoryId, and goodOffersOnly,
 * recalculating each narrowed group's bestOffer, alternatives, counts,
 * Price Verdict, and Next-Week Warning before sorting.
 */
export function filterAndSortProductGroups(
  groups: readonly ProductOfferGroupDto[],
  filters: ClientOfferFilters = {},
): ProductOfferGroupDto[] {
  const rawQuery = filters.q?.trim() ?? "";
  const searchTokens = tokenizeSearchQuery(rawQuery);
  const categoryId = filters.categoryId?.trim() ?? "";
  const goodOffersOnly = filters.goodOffersOnly ?? false;

  if (rawQuery.length > 0 && searchTokens.length === 0) {
    return [];
  }

  const sortMode = resolveOfferSortMode(filters.sort, rawQuery);

  if (
    searchTokens.length === 0 &&
    categoryId.length === 0 &&
    !goodOffersOnly
  ) {
    return sortProductOfferGroups(groups, sortMode);
  }

  const survivingEntries: GroupableOfferInput[] = [];
  const relevanceScores =
    searchTokens.length > 0 ? new Map<string, number>() : undefined;

  for (const group of groups) {
    const groupOffers: OfferDto[] = [
      group.bestOffer.priceVerdict === undefined &&
      group.priceVerdict !== undefined
        ? {
            ...group.bestOffer,
            priceVerdict: group.priceVerdict,
            nextWeekWarning:
              group.bestOffer.nextWeekWarning === undefined
                ? group.nextWeekWarning
                : group.bestOffer.nextWeekWarning,
          }
        : group.bestOffer.nextWeekWarning === undefined &&
            group.nextWeekWarning !== undefined
          ? {
              ...group.bestOffer,
              nextWeekWarning: group.nextWeekWarning,
            }
          : group.bestOffer,
      ...group.alternativeOffers,
    ];

    for (const offer of groupOffers) {
      if (categoryId.length > 0) {
        const effectiveCategoryId = offer.categoryId ?? group.categoryId;
        if (effectiveCategoryId !== categoryId) {
          continue;
        }
      }
      let offerScore: number | null = null;
      if (searchTokens.length > 0) {
        offerScore = scoreOfferSearch(offer, searchTokens);
        if (offerScore === null) {
          continue;
        }
      }
      if (goodOffersOnly && !isGoodPriceVerdict(offer.priceVerdict)) {
        continue;
      }
      if (relevanceScores && offerScore !== null) {
        const prev = relevanceScores.get(group.productId);
        if (prev === undefined || offerScore > prev) {
          relevanceScores.set(group.productId, offerScore);
        }
      }
      survivingEntries.push({
        offer,
        categorySortOrder: group.categorySortOrder,
        groupKey: group.productId,
        productName: group.productName,
        brand: group.brand,
        categoryId: group.categoryId,
        categoryName: group.categoryName,
      });
    }
  }

  return sortProductOfferGroups(
    buildProductOfferGroups(survivingEntries),
    sortMode,
    relevanceScores,
  );
}
