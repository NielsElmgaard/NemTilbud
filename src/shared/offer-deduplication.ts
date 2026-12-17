/**
 * Shared pure deduplication and validity-overlap helper for collapsing
 * same-Chain duplicate Offers across grouping and Price History / Verdict layers.
 */

export interface SameChainOfferComparable {
  id: string;
  chainId: string;
  totalPrice: number;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  packSizeDisplay: string | null;
  minBuyQuantity: number;
  validFrom: string;
  validTo: string;
  imageUrl: string | null;
  description: string | null;
}

export interface DeduplicatedOfferCluster<T extends SameChainOfferComparable> {
  representative: T;
  mergedIds: string[];
}

interface Instant {
  ms: number | null;
  iso: string;
}

interface NormalizedInterval {
  start: Instant;
  end: Instant;
}

function toInstant(iso: string): Instant {
  const ms = Date.parse(iso);
  return { ms: Number.isFinite(ms) ? ms : null, iso };
}

function compareInstants(a: Instant, b: Instant): number {
  if (a.ms !== null && b.ms !== null) {
    return a.ms - b.ms;
  }
  return a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0;
}

function normalizeInterval(validFrom: string, validTo: string): NormalizedInterval {
  const start = toInstant(validFrom);
  const end = toInstant(validTo);
  return compareInstants(start, end) <= 0
    ? { start, end }
    : { start: end, end: start };
}

/**
 * Deterministic representative ordering (returns < 0 when `a` beats `b`):
 * 1. Non-null / non-empty imageUrl before null
 * 2. Longest trimmed description
 * 3. Longest validity window (latest validTo, then earliest validFrom)
 * 4. Alphabetical fallback on id
 */
export function compareOfferRepresentativePriority(
  a: SameChainOfferComparable,
  b: SameChainOfferComparable,
): number {
  const aHasImage = (a.imageUrl?.trim().length ?? 0) > 0;
  const bHasImage = (b.imageUrl?.trim().length ?? 0) > 0;
  if (aHasImage !== bHasImage) {
    return aHasImage ? -1 : 1;
  }

  const aDescLen = (a.description ?? "").trim().length;
  const bDescLen = (b.description ?? "").trim().length;
  if (aDescLen !== bDescLen) {
    return bDescLen - aDescLen;
  }

  const validToDiff = compareInstants(toInstant(b.validTo), toInstant(a.validTo));
  if (validToDiff !== 0) {
    return validToDiff;
  }

  const validFromDiff = compareInstants(
    toInstant(a.validFrom),
    toInstant(b.validFrom),
  );
  if (validFromDiff !== 0) {
    return validFromDiff;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * One key per Product set, whatever order the ids come in: overlapping
 * listings are duplicates only when their Product sets are equal (ADR-0010).
 */
export function productSetKey(productIds: readonly string[]): string {
  return JSON.stringify([...productIds].sort());
}

function buildEquivalenceKey(
  offer: SameChainOfferComparable,
  productIds: readonly string[],
): string {
  return JSON.stringify([
    productSetKey(productIds),
    offer.chainId,
    offer.totalPrice,
    offer.unitPriceMin,
    offer.unitPriceMax,
    offer.packSizeDisplay,
    offer.minBuyQuantity,
  ]);
}

function finalizeCluster<T extends SameChainOfferComparable>(
  clusterOffers: readonly T[],
): DeduplicatedOfferCluster<T> {
  let winner = clusterOffers[0]!;
  for (let i = 1; i < clusterOffers.length; i += 1) {
    const candidate = clusterOffers[i]!;
    if (compareOfferRepresentativePriority(candidate, winner) < 0) {
      winner = candidate;
    }
  }
  const mergedIds = clusterOffers
    .filter((offer) => offer.id !== winner.id)
    .map((offer) => offer.id);
  return { representative: winner, mergedIds };
}

/**
 * Collapse same-Chain duplicate Offers that share their Product set, Chain,
 * price, unit price, pack size, minBuyQuantity, and overlapping validity
 * windows. Listings with different Product sets stay apart (ADR-0010), and
 * Offers without a Product are never collapsed together.
 */
export function deduplicateSameChainOffers<T extends SameChainOfferComparable>(
  candidateOffers: readonly T[],
  productIdsOf: (offer: T) => readonly string[],
): DeduplicatedOfferCluster<T>[] {
  if (candidateOffers.length === 0) {
    return [];
  }

  const results: DeduplicatedOfferCluster<T>[] = [];
  const buckets = new Map<string, T[]>();

  for (const offer of candidateOffers) {
    const productIds = productIdsOf(offer);
    if (productIds.length === 0) {
      results.push({ representative: offer, mergedIds: [] });
      continue;
    }
    const key = buildEquivalenceKey(offer, productIds);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(offer);
    } else {
      buckets.set(key, [offer]);
    }
  }

  for (const bucket of buckets.values()) {
    if (bucket.length === 1) {
      results.push({ representative: bucket[0]!, mergedIds: [] });
      continue;
    }

    const withIntervals = bucket
      .map((offer) => ({
        offer,
        interval: normalizeInterval(offer.validFrom, offer.validTo),
      }))
      .sort((a, b) => {
        const startDiff = compareInstants(a.interval.start, b.interval.start);
        if (startDiff !== 0) {
          return startDiff;
        }
        const endDiff = compareInstants(a.interval.end, b.interval.end);
        if (endDiff !== 0) {
          return endDiff;
        }
        return a.offer.id < b.offer.id ? -1 : a.offer.id > b.offer.id ? 1 : 0;
      });

    let clusterOffers: T[] = [withIntervals[0]!.offer];
    let clusterMaxEnd = withIntervals[0]!.interval.end;

    for (let i = 1; i < withIntervals.length; i += 1) {
      const current = withIntervals[i]!;
      const overlaps =
        compareInstants(current.interval.start, clusterMaxEnd) <= 0;

      if (overlaps) {
        clusterOffers.push(current.offer);
        if (compareInstants(current.interval.end, clusterMaxEnd) > 0) {
          clusterMaxEnd = current.interval.end;
        }
      } else {
        results.push(finalizeCluster(clusterOffers));
        clusterOffers = [current.offer];
        clusterMaxEnd = current.interval.end;
      }
    }

    results.push(finalizeCluster(clusterOffers));
  }

  return results;
}
