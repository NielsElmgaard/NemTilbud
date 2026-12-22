/** Issue #90: scores Brands against the answer key. */
import { slugifyDanish } from "../../../src/server/matching/offer-classifier.js";
import type { AnswerKeyEntry } from "./extraction.js";

export interface BrandScore {
  titles: number;
  /** Titles with no usable answer. They count as wrong, never as "no Brand". */
  failed: number;
  returned: number;
  returnedCorrect: number;
  correct: number;
  mistakes: string[];
}

export function isCorrectBrand(
  entry: Pick<AnswerKeyEntry, "brand" | "accepted">,
  brand: string | null,
): boolean {
  if (brand === null || entry.brand === null) return brand === entry.brand;
  return [entry.brand, ...(entry.accepted ?? [])].some(
    (accepted) => slugifyDanish(accepted) === slugifyDanish(brand),
  );
}

/** `brandOf` returns undefined when the variant has no answer for an entry. */
export function scoreBrands(
  entries: readonly AnswerKeyEntry[],
  brandOf: (entry: AnswerKeyEntry) => string | null | undefined,
): BrandScore {
  const score: BrandScore = {
    titles: entries.length,
    failed: 0,
    returned: 0,
    returnedCorrect: 0,
    correct: 0,
    mistakes: [],
  };
  for (const entry of entries) {
    const brand = brandOf(entry);
    if (brand === undefined) {
      score.failed += 1;
      continue;
    }
    const isCorrect = isCorrectBrand(entry, brand);
    if (brand !== null) score.returned += 1;
    if (isCorrect) score.correct += 1;
    if (isCorrect && brand !== null) score.returnedCorrect += 1;
    if (!isCorrect) {
      score.mistakes.push(
        `${entry.id} "${entry.text}": ${brand ?? "none"}, expected ${entry.brand ?? "none"}`,
      );
    }
  }
  return score;
}
