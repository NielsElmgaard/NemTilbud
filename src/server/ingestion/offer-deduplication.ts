import type { StandardUnit } from "../../shared/types.js";
import { normalizeAliasTitle } from "../alias-rules/alias-rules-service.js";
import type { ExternalCircular } from "./circular-data-source.js";

export interface DeduplicationOfferCandidate {
  id: string;
  chainId: string;
  circularId: string;
  source: string;
  externalId: string;
  title: string;
  description: string | null;
  totalPrice: number;
  prePrice: number | null;
  currency: string;
  imageUrl: string | null;
  validFrom: string;
  validTo: string;
  publishedAt: string | null;
  circularPage: number | null;
  isNonFood: boolean;
  productId: string | null;
  categoryId: string | null;
  brand: string | null;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
  rawQuantityJson: string | null;
  rawSnapshot: string;
}

function parseTimestampMs(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function computeValidityDurationMs(validFrom: string, validTo: string): number {
  const fromMs = parseTimestampMs(validFrom);
  const toMs = parseTimestampMs(validTo);
  if (fromMs === null || toMs === null) {
    return 0;
  }
  return Math.max(0, toMs - fromMs);
}

function comparePublishedAtAsc(a: string | null, b: string | null): number {
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (aMs !== null && bMs !== null) {
    return aMs - bMs;
  }
  if (aMs !== null) {
    return -1;
  }
  if (bMs !== null) {
    return 1;
  }
  return 0;
}

function compareLexicographically(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function compareTimestampAsc(a: string, b: string): number {
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (aMs !== null && bMs !== null) {
    return aMs - bMs;
  }
  return compareLexicographically(a, b);
}

interface IngestionPriorityFields {
  isNonFood: boolean;
  validFrom: string;
  validTo: string;
  publishedAt: string | null;
}

function compareIngestionPriority(
  a: IngestionPriorityFields,
  b: IngestionPriorityFields,
  aTieBreaker: string,
  bTieBreaker: string,
): number {
  if (a.isNonFood !== b.isNonFood) {
    return a.isNonFood ? 1 : -1;
  }
  const durationDiff =
    computeValidityDurationMs(b.validFrom, b.validTo) -
    computeValidityDurationMs(a.validFrom, a.validTo);
  if (durationDiff !== 0) {
    return durationDiff;
  }
  const pubDiff = comparePublishedAtAsc(a.publishedAt, b.publishedAt);
  if (pubDiff !== 0) {
    return pubDiff;
  }
  return compareLexicographically(aTieBreaker, bTieBreaker);
}

/**
 * Sorts a Chain's fetched Circulars before classifying Offers so non-food
 * Circulars fetched earlier cannot pollute newly created Product categories.
 */
export function sortCircularsForIngestion(
  items: readonly ExternalCircular[],
): ExternalCircular[] {
  return [...items].sort((a, b) =>
    compareIngestionPriority(a, b, a.externalId, b.externalId),
  );
}

function buildOfferDeduplicationKey(
  offer: DeduplicationOfferCandidate,
): string {
  const productPart = offer.productId
    ? `product:${offer.productId}`
    : `title:${normalizeAliasTitle(offer.title)}`;
  const totalPriceOre = Math.round(offer.totalPrice * 100);
  const packSizePart =
    offer.standardUnit && offer.unitPriceMin !== null
      ? `unit:${offer.standardUnit}:${Math.round(offer.unitPriceMin * 100)}`
      : `display:${offer.packSizeDisplay ? normalizeAliasTitle(offer.packSizeDisplay) : ""}`;
  const minBuyQuantity = offer.minBuyQuantity || 1;
  return `${productPart}|${totalPriceOre}|${packSizePart}|${minBuyQuantity}`;
}

function mergeOverlapCluster<T extends DeduplicationOfferCandidate>(
  cluster: readonly T[],
): T {
  let winner = cluster[0]!;
  let minValidFrom = winner.validFrom;
  let maxValidTo = winner.validTo;
  let allNonFood = winner.isNonFood;

  for (let i = 1; i < cluster.length; i += 1) {
    const candidate = cluster[i]!;
    if (
      compareIngestionPriority(candidate, winner, candidate.id, winner.id) < 0
    ) {
      winner = candidate;
    }
    if (compareTimestampAsc(candidate.validFrom, minValidFrom) < 0) {
      minValidFrom = candidate.validFrom;
    }
    if (compareTimestampAsc(candidate.validTo, maxValidTo) > 0) {
      maxValidTo = candidate.validTo;
    }
    if (!candidate.isNonFood) {
      allNonFood = false;
    }
  }

  return {
    ...winner,
    validFrom: minValidFrom,
    validTo: maxValidTo,
    isNonFood: allNonFood,
  };
}

/**
 * Deduplicates incoming Offers within a single Chain by clustering identical
 * deal signatures with overlapping (including transitively overlapping) validity
 * windows, selecting one canonical winner and expanding to the union window.
 */
export function deduplicateChainOffers<T extends DeduplicationOfferCandidate>(
  candidates: readonly T[],
): T[] {
  const buckets = new Map<string, T[]>();
  for (const candidate of candidates) {
    const key = buildOfferDeduplicationKey(candidate);
    const list = buckets.get(key);
    if (list) {
      list.push(candidate);
    } else {
      buckets.set(key, [candidate]);
    }
  }

  const canonicalOffers: T[] = [];
  for (const bucket of buckets.values()) {
    const sorted = [...bucket].sort((a, b) => {
      const fromDiff = compareTimestampAsc(a.validFrom, b.validFrom);
      if (fromDiff !== 0) {
        return fromDiff;
      }
      const toDiff = compareTimestampAsc(a.validTo, b.validTo);
      if (toDiff !== 0) {
        return toDiff;
      }
      return compareLexicographically(a.id, b.id);
    });

    let currentCluster: T[] = [sorted[0]!];
    let clusterMaxValidTo = sorted[0]!.validTo;

    for (let i = 1; i < sorted.length; i += 1) {
      const next = sorted[i]!;
      // Bucket is sorted by validFrom asc, so next overlaps the current cluster iff next.validFrom <= clusterMaxValidTo.
      if (compareTimestampAsc(next.validFrom, clusterMaxValidTo) <= 0) {
        currentCluster.push(next);
        if (compareTimestampAsc(next.validTo, clusterMaxValidTo) > 0) {
          clusterMaxValidTo = next.validTo;
        }
      } else {
        canonicalOffers.push(mergeOverlapCluster(currentCluster));
        currentCluster = [next];
        clusterMaxValidTo = next.validTo;
      }
    }

    canonicalOffers.push(mergeOverlapCluster(currentCluster));
  }

  return canonicalOffers;
}
