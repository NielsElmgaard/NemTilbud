import type {
  MemberRequirementDto,
  OptimizeTripPlanResponse,
  StandardUnit,
  TripPlanAssignedEntryDto,
  TripPlanAssignedOfferDto,
  TripPlanChainGroupDto,
  TripPlanChainRefDto,
  TripPlanFreeTextEntryDto,
  TripPlanOptionDto,
  TripPlanPriorityMode,
  TripPlanStatus,
  TripPlanUncoveredEntryDto,
} from "../../shared/types.js";

export interface CheckoutCostBreakdown {
  bundleCount: number;
  effectiveUnits: number;
  checkoutTotal: number;
}

export interface OptimizerChainInfo {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
}

export interface OptimizerCandidateOffer {
  offerId: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  chainSortOrder: number;
  title: string;
  totalPrice: number;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
  validFrom: string;
  validTo: string;
  nonMemberPrice?: number | null;
  memberRequirement?: MemberRequirementDto | null;
}

export interface OptimizerOfferEntry {
  shoppingListEntryId: number;
  label: string;
  quantity: number;
  productId: string | null;
  productName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  selectedOfferId: string | null;
  selectedChainId: string | null;
  selectedChainName: string | null;
  selectedOfferTotalPrice: number | null;
  selectedOfferMinBuyQuantity: number | null;
  candidateOffers: readonly OptimizerCandidateOffer[];
}

export interface OptimizeTripPlanInput {
  eligibleChains: readonly OptimizerChainInfo[];
  maxChains: number;
  priorityMode: TripPlanPriorityMode;
  includeNonFood: boolean;
  offerEntries: readonly OptimizerOfferEntry[];
  freeTextEntries: readonly TripPlanFreeTextEntryDto[];
}

const MAX_ALTERNATIVES = 3;
const EPSILON = 0.0001;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeOfferCheckoutCost(
  totalPrice: number,
  requestedQuantity: number,
  minBuyQuantity: number,
): CheckoutCostBreakdown {
  const safeQuantity = Math.max(1, Math.floor(requestedQuantity));
  const safeMinBuy = Math.max(1, Math.floor(minBuyQuantity));
  const bundleCount = Math.ceil(safeQuantity / safeMinBuy);
  const effectiveUnits = bundleCount * safeMinBuy;
  const checkoutTotal = round2(bundleCount * totalPrice);

  return {
    bundleCount,
    effectiveUnits,
    checkoutTotal,
  };
}

function generateNonEmptySubsetsUpToSize<T>(
  items: readonly T[],
  maxSize: number,
): T[][] {
  const results: T[][] = [];
  const limit = Math.min(items.length, Math.max(0, maxSize));
  const current: T[] = [];

  function backtrack(startIndex: number, targetSize: number): void {
    if (current.length === targetSize) {
      results.push([...current]);
      return;
    }
    const remainingNeeded = targetSize - current.length;
    for (let i = startIndex; i <= items.length - remainingNeeded; i += 1) {
      const item = items[i];
      if (item === undefined) {
        continue;
      }
      current.push(item);
      backtrack(i + 1, targetSize);
      current.pop();
    }
  }

  for (let size = 1; size <= limit; size += 1) {
    backtrack(0, size);
  }

  return results;
}

function compareCandidateOfferForEntry(
  a: { offer: OptimizerCandidateOffer; cost: CheckoutCostBreakdown },
  b: { offer: OptimizerCandidateOffer; cost: CheckoutCostBreakdown },
  selectedOfferId: string | null,
): number {
  const costDiff = a.cost.checkoutTotal - b.cost.checkoutTotal;
  if (Math.abs(costDiff) >= EPSILON) {
    return costDiff;
  }

  // Tie-break by lower Unit Price if available
  const aUnit = a.offer.unitPriceMin;
  const bUnit = b.offer.unitPriceMin;
  if (aUnit !== null && bUnit !== null) {
    const unitDiff = aUnit - bUnit;
    if (Math.abs(unitDiff) >= EPSILON) {
      return unitDiff;
    }
  } else if (aUnit !== null || bUnit !== null) {
    return aUnit !== null ? -1 : 1;
  }

  // Prefer keeping the user's originally clicked Offer when cost & unit price tie
  if (selectedOfferId !== null) {
    const aSelected = a.offer.offerId === selectedOfferId;
    const bSelected = b.offer.offerId === selectedOfferId;
    if (aSelected !== bSelected) {
      return aSelected ? -1 : 1;
    }
  }

  if (a.offer.chainSortOrder !== b.offer.chainSortOrder) {
    return a.offer.chainSortOrder - b.offer.chainSortOrder;
  }

  return a.offer.offerId.localeCompare(b.offer.offerId);
}

function toAssignedOfferDto(
  offer: OptimizerCandidateOffer,
): TripPlanAssignedOfferDto {
  return {
    offerId: offer.offerId,
    chainId: offer.chainId,
    chainName: offer.chainName,
    chainColor: offer.chainColor,
    title: offer.title,
    totalPrice: offer.totalPrice,
    unitPriceMin: offer.unitPriceMin,
    unitPriceMax: offer.unitPriceMax,
    standardUnit: offer.standardUnit,
    minBuyQuantity: offer.minBuyQuantity,
    packSizeDisplay: offer.packSizeDisplay,
    validFrom: offer.validFrom,
    validTo: offer.validTo,
    nonMemberPrice: offer.nonMemberPrice ?? null,
    memberRequirement: offer.memberRequirement ?? null,
  };
}

function computeSelectedOfferBaseline(
  entry: OptimizerOfferEntry,
): number | null {
  if (entry.selectedOfferTotalPrice === null) {
    return null;
  }
  return computeOfferCheckoutCost(
    entry.selectedOfferTotalPrice,
    entry.quantity,
    entry.selectedOfferMinBuyQuantity ?? 1,
  ).checkoutTotal;
}

function toUncoveredEntryDto(
  entry: OptimizerOfferEntry,
  reason: "not_in_selected_chains" | "no_valid_offer",
): TripPlanUncoveredEntryDto {
  return {
    shoppingListEntryId: entry.shoppingListEntryId,
    label: entry.label,
    quantity: entry.quantity,
    productId: entry.productId,
    productName: entry.productName,
    categoryId: entry.categoryId,
    categoryName: entry.categoryName,
    selectedOfferId: entry.selectedOfferId,
    selectedChainId: entry.selectedChainId,
    selectedChainName: entry.selectedChainName,
    selectedOfferTotalPrice: entry.selectedOfferTotalPrice,
    selectedOfferMinBuyQuantity: entry.selectedOfferMinBuyQuantity,
    selectedOfferCheckoutTotal: computeSelectedOfferBaseline(entry),
    reason,
  };
}

interface EvaluatedSubset {
  option: TripPlanOptionDto;
  usedChainCount: number;
  subsetSize: number;
}

function evaluateSubset(
  subset: readonly OptimizerChainInfo[],
  offerEntries: readonly OptimizerOfferEntry[],
): EvaluatedSubset {
  const subsetChainIds = new Set(subset.map((c) => c.id));
  const entriesByChain = new Map<string, TripPlanAssignedEntryDto[]>();
  for (const chain of subset) {
    entriesByChain.set(chain.id, []);
  }

  const uncoveredEntries: TripPlanUncoveredEntryDto[] = [];
  let coveredEntryCount = 0;
  let grandTotal = 0;
  let selectedBaselineTotal = 0;

  for (const entry of offerEntries) {
    let best: {
      offer: OptimizerCandidateOffer;
      cost: CheckoutCostBreakdown;
    } | null = null;

    for (const candidate of entry.candidateOffers) {
      if (!subsetChainIds.has(candidate.chainId)) {
        continue;
      }
      const cost = computeOfferCheckoutCost(
        candidate.totalPrice,
        entry.quantity,
        candidate.minBuyQuantity,
      );
      const wrapped = { offer: candidate, cost };
      if (
        best === null ||
        compareCandidateOfferForEntry(wrapped, best, entry.selectedOfferId) < 0
      ) {
        best = wrapped;
      }
    }

    if (best === null) {
      const reason =
        entry.candidateOffers.length > 0
          ? "not_in_selected_chains"
          : "no_valid_offer";
      uncoveredEntries.push(toUncoveredEntryDto(entry, reason));
      continue;
    }

    const selectedBaseline = computeSelectedOfferBaseline(entry);
    const effectiveBaseline = selectedBaseline ?? best.cost.checkoutTotal;
    const savingsVsSelected = round2(effectiveBaseline - best.cost.checkoutTotal);

    const assignedEntry: TripPlanAssignedEntryDto = {
      shoppingListEntryId: entry.shoppingListEntryId,
      label: entry.label,
      quantity: entry.quantity,
      productId: entry.productId,
      productName: entry.productName,
      categoryId: entry.categoryId,
      categoryName: entry.categoryName,
      selectedOfferId: entry.selectedOfferId,
      selectedChainId: entry.selectedChainId,
      selectedChainName: entry.selectedChainName,
      selectedOfferTotalPrice: entry.selectedOfferTotalPrice,
      selectedOfferMinBuyQuantity: entry.selectedOfferMinBuyQuantity,
      selectedOfferCheckoutTotal: selectedBaseline,
      assignedOffer: toAssignedOfferDto(best.offer),
      switchedChain:
        entry.selectedChainId !== null &&
        entry.selectedChainId !== best.offer.chainId,
      bundleCount: best.cost.bundleCount,
      effectiveUnits: best.cost.effectiveUnits,
      checkoutTotal: best.cost.checkoutTotal,
      savingsVsSelected,
    };

    const bucket = entriesByChain.get(best.offer.chainId);
    if (bucket) {
      bucket.push(assignedEntry);
    }

    coveredEntryCount += 1;
    grandTotal = round2(grandTotal + best.cost.checkoutTotal);
    selectedBaselineTotal = round2(selectedBaselineTotal + effectiveBaseline);
  }

  const chainGroups: TripPlanChainGroupDto[] = [];
  const usedChains: TripPlanChainRefDto[] = [];

  for (const chain of subset) {
    const chainEntries = entriesByChain.get(chain.id) ?? [];
    if (chainEntries.length === 0) {
      continue;
    }
    const subtotal = round2(
      chainEntries.reduce((sum, item) => sum + item.checkoutTotal, 0),
    );
    const selectedBaselineSubtotal = round2(
      chainEntries.reduce(
        (sum, item) =>
          sum + (item.selectedOfferCheckoutTotal ?? item.checkoutTotal),
        0,
      ),
    );
    const savingsVsSelected = round2(selectedBaselineSubtotal - subtotal);

    usedChains.push({
      chainId: chain.id,
      chainName: chain.name,
      chainColor: chain.color,
    });
    chainGroups.push({
      chainId: chain.id,
      chainName: chain.name,
      chainColor: chain.color,
      entries: chainEntries,
      entryCount: chainEntries.length,
      subtotal,
      selectedBaselineSubtotal,
      savingsVsSelected,
    });
  }

  const totalOfferEntryCount = offerEntries.length;
  const uncoveredEntryCount = totalOfferEntryCount - coveredEntryCount;
  const coverageRatio =
    totalOfferEntryCount > 0
      ? round2(coveredEntryCount / totalOfferEntryCount)
      : 1;
  const isFullCoverage =
    totalOfferEntryCount > 0 && coveredEntryCount === totalOfferEntryCount;
  const savingsVsSelected = round2(selectedBaselineTotal - grandTotal);

  return {
    option: {
      chainIds: usedChains.map((c) => c.chainId),
      chains: usedChains,
      chainGroups,
      coveredEntryCount,
      totalOfferEntryCount,
      uncoveredEntryCount,
      coverageRatio,
      isFullCoverage,
      grandTotal,
      selectedBaselineTotal,
      savingsVsSelected,
      uncoveredEntries,
    },
    usedChainCount: usedChains.length,
    subsetSize: subset.length,
  };
}

function compareOptions(
  a: TripPlanOptionDto,
  b: TripPlanOptionDto,
  priorityMode: TripPlanPriorityMode,
): number {
  if (priorityMode === "lowest_total_then_max_coverage") {
    const totalDiff = a.grandTotal - b.grandTotal;
    if (Math.abs(totalDiff) >= EPSILON) {
      return totalDiff;
    }
    if (a.coveredEntryCount !== b.coveredEntryCount) {
      return b.coveredEntryCount - a.coveredEntryCount;
    }
  } else {
    // max_coverage_then_lowest_total and full_coverage_only (within same coverage tier)
    if (a.coveredEntryCount !== b.coveredEntryCount) {
      return b.coveredEntryCount - a.coveredEntryCount;
    }
    const totalDiff = a.grandTotal - b.grandTotal;
    if (Math.abs(totalDiff) >= EPSILON) {
      return totalDiff;
    }
  }

  if (a.chains.length !== b.chains.length) {
    return a.chains.length - b.chains.length;
  }

  const savingsDiff = b.savingsVsSelected - a.savingsVsSelected;
  if (Math.abs(savingsDiff) >= EPSILON) {
    return savingsDiff;
  }

  return a.chainIds.join(",").localeCompare(b.chainIds.join(","));
}

function computeMinChainsForFullCoverage(
  eligibleChains: readonly OptimizerChainInfo[],
  offerEntries: readonly OptimizerOfferEntry[],
): number | null {
  if (offerEntries.length === 0) {
    return 0;
  }

  // Every offer entry must have at least one valid candidate Offer among eligible Chains
  const entryChainMasks: number[] = [];
  const chainIndexById = new Map<string, number>();
  eligibleChains.forEach((chain, idx) => {
    chainIndexById.set(chain.id, idx);
  });

  // For > 30 chains fall back to set check; in practice Danish chains are ~5-10
  const useBitmask = eligibleChains.length <= 30;
  const entryChainSets: Set<string>[] = [];

  for (const entry of offerEntries) {
    if (entry.candidateOffers.length === 0) {
      return null;
    }
    if (useBitmask) {
      let mask = 0;
      for (const candidate of entry.candidateOffers) {
        const idx = chainIndexById.get(candidate.chainId);
        if (idx !== undefined) {
          mask |= 1 << idx;
        }
      }
      if (mask === 0) {
        return null;
      }
      entryChainMasks.push(mask);
    } else {
      const set = new Set<string>();
      for (const candidate of entry.candidateOffers) {
        if (chainIndexById.has(candidate.chainId)) {
          set.add(candidate.chainId);
        }
      }
      if (set.size === 0) {
        return null;
      }
      entryChainSets.push(set);
    }
  }

  const m = eligibleChains.length;

  function hasCoverOfSize(targetSize: number): boolean {
    if (useBitmask) {
      let found = false;
      function searchMask(start: number, picked: number, mask: number): void {
        if (found) {
          return;
        }
        if (picked === targetSize) {
          for (const entryMask of entryChainMasks) {
            if ((entryMask & mask) === 0) {
              return;
            }
          }
          found = true;
          return;
        }
        const remaining = targetSize - picked;
        for (let i = start; i <= m - remaining; i += 1) {
          searchMask(i + 1, picked + 1, mask | (1 << i));
          if (found) {
            return;
          }
        }
      }
      searchMask(0, 0, 0);
      return found;
    }

    const subsets = generateNonEmptySubsetsUpToSize(eligibleChains, targetSize).filter(
      (s) => s.length === targetSize,
    );
    for (const subset of subsets) {
      const ids = new Set(subset.map((c) => c.id));
      const coversAll = entryChainSets.every((set) => {
        for (const id of ids) {
          if (set.has(id)) {
            return true;
          }
        }
        return false;
      });
      if (coversAll) {
        return true;
      }
    }
    return false;
  }

  for (let size = 1; size <= m; size += 1) {
    if (hasCoverOfSize(size)) {
      return size;
    }
  }

  return null;
}

export function optimizeTripPlan(
  input: OptimizeTripPlanInput,
): OptimizeTripPlanResponse {
  const {
    eligibleChains,
    maxChains,
    priorityMode,
    includeNonFood,
    offerEntries,
    freeTextEntries,
  } = input;

  const eligibleChainIds = eligibleChains.map((c) => c.id);
  const effectiveMaxChains = Math.min(
    Math.max(1, maxChains),
    Math.max(1, eligibleChains.length),
  );

  if (offerEntries.length === 0) {
    return {
      status: "empty",
      priorityMode,
      maxChains,
      effectiveMaxChains,
      eligibleChainIds,
      includeNonFood,
      evaluatedSubsetCount: 0,
      totalOfferEntryCount: 0,
      freeTextEntryCount: freeTextEntries.length,
      fullCoverageFeasible: true,
      minChainsForFullCoverage: 0,
      recommendedPlan: null,
      alternatives: [],
      uncoveredEntries: [],
      freeTextEntries: [...freeTextEntries],
    };
  }

  const subsets = generateNonEmptySubsetsUpToSize(
    eligibleChains,
    effectiveMaxChains,
  );
  const evaluatedSubsetCount = subsets.length;

  // Evaluate every non-empty subset of size <= effectiveMaxChains.
  // Keep only non-redundant subsets where every selected Chain actually contributes >= 1 entry
  // (any subset with an unused Chain has a strict smaller subset already evaluated with identical
  // assignments, cost, and coverage).
  const distinctOptionsByKey = new Map<string, TripPlanOptionDto>();

  for (const subset of subsets) {
    const evaluated = evaluateSubset(subset, offerEntries);
    if (evaluated.option.coveredEntryCount === 0) {
      continue;
    }
    if (evaluated.usedChainCount !== evaluated.subsetSize) {
      continue;
    }
    const key = evaluated.option.chainIds.join(",");
    if (!distinctOptionsByKey.has(key)) {
      distinctOptionsByKey.set(key, evaluated.option);
    }
  }

  const validOptions = [...distinctOptionsByKey.values()];
  const minChainsForFullCoverage = computeMinChainsForFullCoverage(
    eligibleChains,
    offerEntries,
  );

  const fullCoverageOptions = validOptions.filter((opt) => opt.isFullCoverage);
  const fullCoverageFeasible = fullCoverageOptions.length > 0;

  if (validOptions.length === 0) {
    const allUncovered = offerEntries.map((entry) =>
      toUncoveredEntryDto(
        entry,
        entry.candidateOffers.length > 0
          ? "not_in_selected_chains"
          : "no_valid_offer",
      ),
    );
    const status: TripPlanStatus =
      priorityMode === "full_coverage_only"
        ? "full_coverage_infeasible"
        : "no_matching_offers";

    return {
      status,
      priorityMode,
      maxChains,
      effectiveMaxChains,
      eligibleChainIds,
      includeNonFood,
      evaluatedSubsetCount,
      totalOfferEntryCount: offerEntries.length,
      freeTextEntryCount: freeTextEntries.length,
      fullCoverageFeasible: false,
      minChainsForFullCoverage,
      recommendedPlan: null,
      alternatives: [],
      uncoveredEntries: allUncovered,
      freeTextEntries: [...freeTextEntries],
    };
  }

  let rankedPool: TripPlanOptionDto[];
  let status: TripPlanStatus;

  if (priorityMode === "full_coverage_only") {
    if (fullCoverageFeasible) {
      rankedPool = [...fullCoverageOptions].sort((a, b) =>
        compareOptions(a, b, "full_coverage_only"),
      );
      status = "optimal";
    } else {
      rankedPool = [...validOptions].sort((a, b) =>
        compareOptions(a, b, "max_coverage_then_lowest_total"),
      );
      status = "full_coverage_infeasible";
    }
  } else {
    rankedPool = [...validOptions].sort((a, b) =>
      compareOptions(a, b, priorityMode),
    );
    status = "optimal";
  }

  const recommendedPlan = rankedPool[0] ?? null;
  const alternatives = rankedPool.slice(1, 1 + MAX_ALTERNATIVES);

  return {
    status,
    priorityMode,
    maxChains,
    effectiveMaxChains,
    eligibleChainIds,
    includeNonFood,
    evaluatedSubsetCount,
    totalOfferEntryCount: offerEntries.length,
    freeTextEntryCount: freeTextEntries.length,
    fullCoverageFeasible,
    minChainsForFullCoverage,
    recommendedPlan,
    alternatives,
    uncoveredEntries: recommendedPlan?.uncoveredEntries ?? [],
    freeTextEntries: [...freeTextEntries],
  };
}
