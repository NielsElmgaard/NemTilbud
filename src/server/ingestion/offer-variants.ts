import type { OfferVariant, OfferVariantsAnswer } from "./offer-variant-source.js";

/**
 * An Offer's variants as stored in `offers.variants_json`: null means never
 * read, an empty list means read without variants (ADR-0012).
 */
export type StoredVariantsJson = string | null;

const NO_VARIANTS_JSON = "[]";

export function toStoredVariants(
  answer: OfferVariantsAnswer | undefined,
): StoredVariantsJson {
  return answer?.status === "read"
    ? JSON.stringify(
        answer.variants.map(({ name, size, unit, imageUrl }): OfferVariant => ({
          name,
          size,
          unit,
          imageUrl: imageUrl ?? null,
        })),
      )
    : null;
}

/** The variants in a stored value: none when never read. */
export function parseStoredVariants(stored: StoredVariantsJson): OfferVariant[] {
  return stored === null ? [] : (JSON.parse(stored) as OfferVariant[]);
}

export function hasStoredVariants(stored: StoredVariantsJson): boolean {
  return stored !== null && stored !== NO_VARIANTS_JSON;
}

function hasStoredVariantImages(stored: StoredVariantsJson): boolean {
  if (!hasStoredVariants(stored)) {
    return false;
  }
  try {
    const parsed = JSON.parse(stored!);
    return (
      Array.isArray(parsed) &&
      parsed.some(
        (variant) =>
          typeof variant === "object" &&
          variant !== null &&
          typeof variant.imageUrl === "string" &&
          variant.imageUrl.trim().length > 0,
      )
    );
  } catch {
    return false;
  }
}

/**
 * The variants to keep out of several sources, best first: the first with
 * image URLs (so existing imageless rows can be upgraded without downgrading),
 * otherwise the first that has any variants, since neither an empty nor a
 * missing answer may replace variants that cannot be read again. Otherwise it
 * only matters whether any was read.
 */
export function preferStoredVariants(
  ...bestFirst: readonly StoredVariantsJson[]
): StoredVariantsJson {
  return (
    bestFirst.find(hasStoredVariantImages) ??
    bestFirst.find(hasStoredVariants) ??
    bestFirst.find((stored) => stored !== null) ??
    null
  );
}

/** Each cause the source gave for a missing answer, with its Offer count. */
export function summarizeUnavailable(
  answers: ReadonlyMap<string, OfferVariantsAnswer>,
  offerExternalIds: readonly string[],
): Map<string, number> {
  const countByCause = new Map<string, number>();
  for (const id of new Set(offerExternalIds)) {
    const answer = answers.get(id);
    if (answer?.status !== "read") {
      const cause = answer?.cause ?? "intet svar";
      countByCause.set(cause, (countByCause.get(cause) ?? 0) + 1);
    }
  }
  return countByCause;
}
