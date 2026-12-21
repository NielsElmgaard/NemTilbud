import { productSetKey } from "../../shared/offer-deduplication.js";
import type { StandardUnit } from "../../shared/types.js";
import { normalizeAliasTitle } from "../alias-rules/alias-rules-service.js";
import type { MemberPricingColumns } from "../normalization/member-pricing.js";
import { normalizeUnitPrice } from "../normalization/unit-price.js";
import type { ExternalCircular, ExternalQuantity } from "./circular-data-source.js";
import { preferStoredVariants, type StoredVariantsJson } from "./offer-variants.js";

export interface OfferClusterCandidate extends MemberPricingColumns {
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
  /** Any copy merged into this Offer was listed in a Non-food Circular (#75). */
  listedInNonFoodCircular: boolean;
  /** The Offer's linked Products: duplicates must have equal sets (ADR-0010). */
  productIds: readonly string[];
  categoryId: string | null;
  brand: string | null;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: string | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
  rawQuantityJson: string | null;
  /** Not part of the deduplication key (ADR-0012). */
  variantsJson: StoredVariantsJson;
  rawSnapshot: string;
  firstSyncedAt?: string | null;
}

export interface DeduplicationOfferCandidate extends OfferClusterCandidate {
  standardUnit: StandardUnit | null;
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

function compareNullableTimestampAsc(a: string | null, b: string | null): number {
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

/** Compares two non-null ISO timestamp strings chronologically (falling back to lexicographical order). */
export function compareTimestampAsc(a: string, b: string): number {
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (aMs !== null && bMs !== null) {
    return aMs - bMs;
  }
  return compareLexicographically(a, b);
}

interface OfferPriorityFields {
  isNonFood: boolean;
  validFrom: string;
  validTo: string;
  publishedAt: string | null;
  firstSyncedAt?: string | null;
}

function compareIngestionPriority(
  a: OfferPriorityFields,
  b: OfferPriorityFields,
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
  const pubDiff = compareNullableTimestampAsc(a.publishedAt, b.publishedAt);
  if (pubDiff !== 0) {
    return pubDiff;
  }
  const firstSyncedDiff = compareNullableTimestampAsc(
    a.firstSyncedAt ?? null,
    b.firstSyncedAt ?? null,
  );
  if (firstSyncedDiff !== 0) {
    return firstSyncedDiff;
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

/** Appends `item` to the array bucket stored at `key` in `map`. */
export function pushToBucket<K, V>(map: Map<K, V[]>, key: K, item: V): void {
  const bucket = map.get(key);
  if (bucket) {
    bucket.push(item);
  } else {
    map.set(key, [item]);
  }
}

/** The Tjek quantity in an `offers.raw_quantity_json` value. */
export function parseRawQuantity(rawQuantityJson: string | null): ExternalQuantity | null {
  if (!rawQuantityJson) {
    return null;
  }
  try {
    return JSON.parse(rawQuantityJson) as ExternalQuantity;
  } catch {
    return null;
  }
}

/** Builds the canonical deduplication key for an Offer within a Chain. */
export function buildOfferDeduplicationKey(
  offer: OfferClusterCandidate,
): string {
  const productPart =
    offer.productIds.length > 0
      ? `product:${productSetKey(offer.productIds)}`
      : `title:${normalizeAliasTitle(offer.title)}`;
  const totalPriceOre = Math.round(offer.totalPrice * 100);

  let standardUnit = offer.standardUnit;
  let unitPriceMin = offer.unitPriceMin;
  let packSizeDisplay = offer.packSizeDisplay;
  let minBuyQuantity = offer.minBuyQuantity || 1;

  // Non-food Offers suppress text weight/volume unit-price parsing; recover
  // the normalized pack signature so food + non-food copies still match.
  if (
    offer.isNonFood &&
    (standardUnit === null || standardUnit === "stk")
  ) {
    const recovered = normalizeUnitPrice({
      title: offer.title,
      description: offer.description,
      totalPrice: offer.totalPrice,
      rawQuantity: parseRawQuantity(offer.rawQuantityJson),
      isNonFood: false,
    });
    if (recovered.standardUnit && recovered.unitPriceMin !== null) {
      standardUnit = recovered.standardUnit;
      unitPriceMin = recovered.unitPriceMin;
      packSizeDisplay = recovered.packSizeDisplay;
      minBuyQuantity = recovered.minBuyQuantity || minBuyQuantity;
    } else if (recovered.packSizeDisplay && !packSizeDisplay) {
      packSizeDisplay = recovered.packSizeDisplay;
      minBuyQuantity = recovered.minBuyQuantity || minBuyQuantity;
    }
  }

  const packSizePart =
    standardUnit && unitPriceMin !== null
      ? `unit:${standardUnit}:${Math.round(unitPriceMin * 100)}`
      : `display:${packSizeDisplay ? normalizeAliasTitle(packSizeDisplay) : ""}`;
  return `${productPart}|${totalPriceOre}|${packSizePart}|${minBuyQuantity}`;
}

/** Returns true when two Offer validity windows overlap (inclusive of endpoints). */
export function offersOverlap(
  a: Pick<OfferClusterCandidate, "validFrom" | "validTo">,
  b: Pick<OfferClusterCandidate, "validFrom" | "validTo">,
): boolean {
  return (
    compareTimestampAsc(a.validFrom, b.validTo) <= 0 &&
    compareTimestampAsc(b.validFrom, a.validTo) <= 0
  );
}

/** Returns the earlier of two validity timestamps. */
export function minValidityTimestamp(a: string, b: string): string {
  return compareTimestampAsc(a, b) <= 0 ? a : b;
}

/** Returns the later of two validity timestamps. */
export function maxValidityTimestamp(a: string, b: string): string {
  return compareTimestampAsc(a, b) >= 0 ? a : b;
}

/** Returns the earlier of two nullable timestamps, preserving non-null values. */
export function minNullableTimestamp(
  a: string | null,
  b: string | null,
): string | null {
  if (a === null) {
    return b;
  }
  if (b === null) {
    return a;
  }
  return minValidityTimestamp(a, b);
}

/**
 * Compares two Offers by canonical ingestion priority (food before non-food,
 * longest validity window, earliest publishedAt, earliest firstSyncedAt, id).
 */
export function compareOfferPriority(
  a: OfferPriorityFields & { id: string },
  b: OfferPriorityFields & { id: string },
): number {
  return compareIngestionPriority(a, b, a.id, b.id);
}

/** What the surviving Offer takes from every merged copy, not from one alone. */
export interface MergedOfferFields {
  /** The union of the copies' validity windows. */
  validFrom: string;
  validTo: string;
  /** OR of every copy: the Non-food Circular signal survives merging (#75). */
  listedInNonFoodCircular: boolean;
  /** The survivor's variants, or another copy's when it has none (ADR-0012). */
  variantsJson: StoredVariantsJson;
}

export interface OfferClusterSummary<T extends OfferClusterCandidate> {
  winner: T;
  merged: MergedOfferFields;
  redundant: T[];
}

/** Summarizes an overlapping Offer cluster into its winner, union bounds, and redundant rows. */
export function summarizeOfferCluster<T extends OfferClusterCandidate>(
  cluster: readonly T[],
): OfferClusterSummary<T> {
  let winner = cluster[0]!;
  let minValidFrom = winner.validFrom;
  let maxValidTo = winner.validTo;
  let listedInNonFoodCircular = Boolean(winner.listedInNonFoodCircular);

  for (let i = 1; i < cluster.length; i += 1) {
    const candidate = cluster[i]!;
    if (compareOfferPriority(candidate, winner) < 0) {
      winner = candidate;
    }
    minValidFrom = minValidityTimestamp(minValidFrom, candidate.validFrom);
    maxValidTo = maxValidityTimestamp(maxValidTo, candidate.validTo);
    if (candidate.listedInNonFoodCircular) {
      listedInNonFoodCircular = true;
    }
  }

  const redundant = cluster.filter((candidate) => candidate.id !== winner.id);
  return {
    winner,
    merged: {
      validFrom: minValidFrom,
      validTo: maxValidTo,
      listedInNonFoodCircular,
      variantsJson: preferStoredVariants(
        winner.variantsJson,
        ...redundant.map((offer) => offer.variantsJson),
      ),
    },
    redundant,
  };
}

function mergeOverlapCluster<T extends OfferClusterCandidate>(
  cluster: readonly T[],
): T {
  const { winner, merged } = summarizeOfferCluster(cluster);
  return { ...winner, ...merged };
}

/**
 * Clusters Offers within a single Chain that share a deduplication key and have
 * overlapping (including transitively overlapping) validity windows.
 */
export function clusterOverlappingOffers<T extends OfferClusterCandidate>(
  candidates: readonly T[],
): T[][] {
  const buckets = new Map<string, T[]>();
  for (const candidate of candidates) {
    pushToBucket(buckets, buildOfferDeduplicationKey(candidate), candidate);
  }

  const clusters: T[][] = [];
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
        clusterMaxValidTo = maxValidityTimestamp(
          clusterMaxValidTo,
          next.validTo,
        );
      } else {
        clusters.push(currentCluster);
        currentCluster = [next];
        clusterMaxValidTo = next.validTo;
      }
    }

    clusters.push(currentCluster);
  }

  return clusters;
}

/**
 * Deduplicates incoming Offers within a single Chain by clustering Offers
 * with matching Offer deduplication keys and overlapping (including transitively
 * overlapping) validity windows, selecting one canonical winner and expanding
 * to the union window.
 */
export function deduplicateChainOffers<T extends OfferClusterCandidate>(
  candidates: readonly T[],
): T[] {
  return clusterOverlappingOffers(candidates).map(mergeOverlapCluster);
}

/**
 * Returns the IDs of Offers that are not listed in a Non-food Circular
 * themselves but share an overlapping duplicate cluster with one that is, so
 * Sync and backfill can resolve them with the merged Non-food Circular signal
 * before the cluster collapses onto its canonical winner (#75).
 */
export function findOffersListedThroughDuplicates(
  candidates: readonly OfferClusterCandidate[],
): Set<string> {
  const ids = new Set<string>();
  for (const cluster of clusterOverlappingOffers(candidates)) {
    if (!cluster.some((member) => member.listedInNonFoodCircular)) {
      continue;
    }
    for (const member of cluster) {
      if (!member.listedInNonFoodCircular) {
        ids.add(member.id);
      }
    }
  }
  return ids;
}
