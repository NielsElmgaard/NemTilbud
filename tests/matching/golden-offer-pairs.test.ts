import { describe, expect, it } from "vitest";
import { DeterministicOfferClassifier } from "../../src/server/matching/offer-classifier.js";
import {
  describePair,
  goldenSet,
  type GoldenPair,
  scoreGoldenSet,
  VERDICTS,
} from "../helpers/golden-offer-pairs.js";

/** Ratchet: `different` pairs that are merged today. Only remove entries. */
const KNOWN_WRONG_MERGES: readonly string[] = [];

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
  "seed-84",
  "seed-85",
  "seed-156",
  "seed-207",
];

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
  it("has unique ids, valid verdicts and known ids in the ratchet lists", () => {
    const invalidVerdicts = goldenSet.filter(
      (pair) => !VERDICTS.includes(pair.verdict),
    );
    expect(invalidVerdicts).toEqual([]);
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
