import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import {
  alternativeTitles,
  classifyAlternatives,
} from "../../src/server/matching/alternative-offers.js";
import type {
  OfferClassificationInput,
  OfferClassifier,
} from "../../src/server/matching/offer-classifier.js";
import goldenSetJson from "../fixtures/golden-offer-pairs.json" with { type: "json" };

/**
 * Golden set of judged Offer pairs (#87). Scores Product matching through the
 * OfferClassifier seam (ADR-0001) and counts Wrong Merges and Missed Merges
 * (see GLOSSARY.md). Seed pairs `seed-<n>` keep the pair number from the prod
 * review on 2026-12-16. Hand-written pairs: `known-*` were Wrong Merges until
 * one-character tokens were kept in the key (#85); `digit-*` are same-Brand
 * Offers that differ only by a number and must not be fuzzy-matched (#85).
 * An Alternative Offer links to one Product per alternative (ADR-0010), so a
 * pair is merged when both Offers link to the same set of Products.
 */

export const VERDICTS = ["same", "different", "undecided"] as const;
type Verdict = (typeof VERDICTS)[number];

export interface GoldenOffer {
  title: string;
  description: string | null;
  chain: string;
}

export interface GoldenPair {
  id: string;
  n?: number;
  verdict: Verdict;
  a: GoldenOffer;
  b: GoldenOffer;
}

export const goldenSet = goldenSetJson as GoldenPair[];

export const categories = INITIAL_CATEGORIES.map((category) => ({
  id: category.id,
  name: category.name,
}));

function classifyOffer(
  classifier: OfferClassifier,
  offer: GoldenOffer,
  existingProducts: OfferClassificationInput["existingProducts"],
) {
  return classifyAlternatives(
    classifier,
    {
      title: offer.title,
      description: offer.description,
      isNonFood: false,
      chainId: offer.chain,
      existingProducts,
      categories,
    },
    alternativeTitles(offer.title, offer.description),
  ).map((alternative) => alternative.classification);
}

function productSet(results: readonly { productId: string }[]): string {
  return JSON.stringify([...new Set(results.map((r) => r.productId))].sort());
}

/** Classify `second` with `first`'s Products as the only existing Products. */
function landsOnSameProducts(
  classifier: OfferClassifier,
  first: GoldenOffer,
  second: GoldenOffer,
): boolean {
  const firstResults = classifyOffer(classifier, first, []);
  const secondResults = classifyOffer(
    classifier,
    second,
    firstResults.map((result) => ({
      id: result.productId,
      name: result.productName,
      normalizedKey: result.normalizedKey,
      brand: result.brand,
      categoryId: result.categoryId,
    })),
  );
  return productSet(secondResults) === productSet(firstResults);
}

/** A pair is merged when it lands on one Product set in either order. */
export function isMerged(classifier: OfferClassifier, pair: GoldenPair): boolean {
  return (
    landsOnSameProducts(classifier, pair.a, pair.b) ||
    landsOnSameProducts(classifier, pair.b, pair.a)
  );
}

export function describePair(pair: GoldenPair): string {
  return `${pair.id}: "${pair.a.title}" / "${pair.b.title}"`;
}

export function scoreGoldenSet(classifier: OfferClassifier) {
  const wrongMerges: GoldenPair[] = [];
  const missedMerges: GoldenPair[] = [];
  for (const pair of goldenSet) {
    if (pair.verdict === "undecided") continue;
    const merged = isMerged(classifier, pair);
    if (pair.verdict === "different" && merged) wrongMerges.push(pair);
    if (pair.verdict === "same" && !merged) missedMerges.push(pair);
  }
  return { wrongMerges, missedMerges };
}
