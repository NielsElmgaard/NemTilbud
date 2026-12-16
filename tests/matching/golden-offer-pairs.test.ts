import { describe, expect, it } from "vitest";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import {
  DeterministicOfferClassifier,
  type OfferClassifier,
} from "../../src/server/matching/offer-classifier.js";
import goldenSetJson from "../fixtures/golden-offer-pairs.json" with { type: "json" };

/**
 * Golden set of judged Offer pairs (#87). Scores Product matching through the
 * OfferClassifier seam (ADR-0001) and counts Wrong Merges and Missed Merges
 * (see GLOSSARY.md). Seed pairs `seed-<n>` keep the pair number from the prod
 * review on 2026-12-16; `known-*` pairs are hand-written known Wrong Merges.
 */

type Verdict = "same" | "different" | "undecided";

interface GoldenOffer {
  title: string;
  description: string | null;
  chain: string;
}

interface GoldenPair {
  id: string;
  n?: number;
  verdict: Verdict;
  a: GoldenOffer;
  b: GoldenOffer;
}

const goldenSet = goldenSetJson as GoldenPair[];

/** Ratchet: `different` pairs that are merged today. Only remove entries. */
const KNOWN_WRONG_MERGES: readonly string[] = [
  "known-hakket-oksekoed",
  "known-faustino",
  "known-vitamin",
  "known-skrabeaeg",
];

/** Ratchet: `same` pairs that are not merged today. Only remove entries. */
const KNOWN_MISSED_MERGES: readonly string[] = [
  "seed-1",
  "seed-16",
  "seed-22",
  "seed-34",
  "seed-40",
  "seed-44",
  "seed-52",
  "seed-79",
  "seed-83",
  "seed-156",
  "seed-207",
];

const categories = INITIAL_CATEGORIES.map((category) => ({
  id: category.id,
  name: category.name,
}));

function classifyAlone(classifier: OfferClassifier, offer: GoldenOffer) {
  return classifier.classify({
    title: offer.title,
    description: offer.description,
    isNonFood: false,
    chainId: offer.chain,
    existingProducts: [],
    categories,
  });
}

/** Classify `second` with `first`'s Product as the only existing Product. */
function landsOnSameProduct(
  classifier: OfferClassifier,
  first: GoldenOffer,
  second: GoldenOffer,
): boolean {
  const firstResult = classifyAlone(classifier, first);
  const secondResult = classifier.classify({
    title: second.title,
    description: second.description,
    isNonFood: false,
    chainId: second.chain,
    existingProducts: [
      {
        id: firstResult.productId,
        name: firstResult.productName,
        normalizedKey: firstResult.normalizedKey,
        brand: firstResult.brand,
        categoryId: firstResult.categoryId,
      },
    ],
    categories,
  });
  return secondResult.productId === firstResult.productId;
}

/** A pair is merged when it lands on one Product in either order. */
function isMerged(classifier: OfferClassifier, pair: GoldenPair): boolean {
  return (
    landsOnSameProduct(classifier, pair.a, pair.b) ||
    landsOnSameProduct(classifier, pair.b, pair.a)
  );
}

function describePair(pair: GoldenPair): string {
  return `${pair.id}: "${pair.a.title}" / "${pair.b.title}"`;
}

function scoreGoldenSet(classifier: OfferClassifier) {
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

function ratchetProblems(
  label: string,
  listName: string,
  failing: readonly GoldenPair[],
  known: readonly string[],
): string[] {
  const failingIds = new Set(failing.map((pair) => pair.id));
  const knownIds = new Set(known);
  const problems: string[] = [];
  for (const pair of failing) {
    if (!knownIds.has(pair.id)) {
      problems.push(`New ${label}: ${describePair(pair)}`);
    }
  }
  for (const id of known) {
    if (!failingIds.has(id)) {
      problems.push(
        `${id} is no longer a ${label}: remove it from ${listName}`,
      );
    }
  }
  return problems;
}

describe("Golden set of Offer pairs (#87)", () => {
  it("has unique ids and only known pair ids in the ratchet lists", () => {
    const ids = goldenSet.map((pair) => pair.id);
    expect(new Set(ids).size).toBe(ids.length);
    const unknown = [...KNOWN_WRONG_MERGES, ...KNOWN_MISSED_MERGES].filter(
      (id) => !ids.includes(id),
    );
    expect(unknown).toEqual([]);
  });

  it("has no Wrong Merges or Missed Merges beyond the known failures", () => {
    const { wrongMerges, missedMerges } = scoreGoldenSet(
      new DeterministicOfferClassifier(),
    );

    console.log(
      `Golden set: ${wrongMerges.length} Wrong Merges, ${missedMerges.length} Missed Merges`,
    );

    expect([
      ...ratchetProblems(
        "Wrong Merge",
        "KNOWN_WRONG_MERGES",
        wrongMerges,
        KNOWN_WRONG_MERGES,
      ),
      ...ratchetProblems(
        "Missed Merge",
        "KNOWN_MISSED_MERGES",
        missedMerges,
        KNOWN_MISSED_MERGES,
      ),
    ]).toEqual([]);
  });
});
