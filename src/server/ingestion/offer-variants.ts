import type { OfferVariantDto } from "../../shared/types.js";
import {
  normalizeVariantImageUrl,
  normalizeVariantSizeAndUnit,
  parseStoredVariantDtos,
  variantIdentityKey,
} from "../../shared/variant-utils.js";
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
        answer.variants.map(({ name, size, unit, imageUrl }): OfferVariant => {
          const normalized = normalizeVariantSizeAndUnit(size, unit);
          return {
            name,
            size: normalized.size,
            unit: normalized.unit,
            imageUrl: normalizeVariantImageUrl(imageUrl),
          };
        }),
      )
    : null;
}

/** The variants in a stored value: none when never read or invalid. */
export function parseStoredVariants(stored: StoredVariantsJson): OfferVariant[] {
  return parseStoredVariantDtos(stored);
}

export function hasStoredVariants(stored: StoredVariantsJson): boolean {
  return stored !== null && stored !== NO_VARIANTS_JSON;
}

function hasStoredVariantImages(stored: StoredVariantsJson): boolean {
  return parseStoredVariantDtos(stored).some(
    (variant) => variant.imageUrl !== null,
  );
}

function extractUnambiguousImageUrls(
  variants: readonly OfferVariantDto[],
): Map<string, string> {
  const urlsByKey = new Map<string, string | null>();
  for (const variant of variants) {
    if (variant.imageUrl === null) {
      continue;
    }
    const key = variantIdentityKey(variant);
    const existing = urlsByKey.get(key);
    if (existing === undefined) {
      urlsByKey.set(key, variant.imageUrl);
    } else if (existing !== variant.imageUrl) {
      urlsByKey.set(key, null);
    }
  }
  const result = new Map<string, string>();
  for (const [key, url] of urlsByKey) {
    if (url !== null) {
      result.set(key, url);
    }
  }
  return result;
}

/**
 * The variants to keep out of several sources, best first: the first with valid
 * `https:` image URLs (preserving its order), otherwise the first that has any
 * variants, since neither an empty nor a missing answer may replace variants
 * that cannot be read again. Any variant in the chosen base lacking an image
 * inherits an unambiguous valid `https:` `imageUrl` from another candidate with
 * the same normalized `(name, size, unit)`.
 */
export function preferStoredVariants(
  ...bestFirst: readonly StoredVariantsJson[]
): StoredVariantsJson {
  let baseIndex = bestFirst.findIndex(hasStoredVariantImages);
  if (baseIndex === -1) {
    baseIndex = bestFirst.findIndex(hasStoredVariants);
  }
  if (baseIndex === -1) {
    return bestFirst.find((stored) => stored !== null) ?? null;
  }

  const baseJson = bestFirst[baseIndex]!;
  const baseVariants = parseStoredVariantDtos(baseJson);
  if (baseVariants.length === 0) {
    return baseJson;
  }

  const keysWithImageInBase = new Set<string>();
  const fillableKeys = new Set<string>();
  for (const variant of baseVariants) {
    const key = variantIdentityKey(variant);
    if (variant.imageUrl !== null) {
      keysWithImageInBase.add(key);
    } else {
      fillableKeys.add(key);
    }
  }
  for (const key of keysWithImageInBase) {
    fillableKeys.delete(key);
  }
  if (fillableKeys.size === 0) {
    return baseJson;
  }

  let didFill = false;
  for (let i = 0; i < bestFirst.length && fillableKeys.size > 0; i++) {
    if (i === baseIndex) {
      continue;
    }
    const candidate = bestFirst[i]!;
    if (!hasStoredVariants(candidate)) {
      continue;
    }
    const candidateUrls = extractUnambiguousImageUrls(
      parseStoredVariantDtos(candidate),
    );
    if (candidateUrls.size === 0) {
      continue;
    }
    for (const variant of baseVariants) {
      if (variant.imageUrl !== null) {
        continue;
      }
      const key = variantIdentityKey(variant);
      if (!fillableKeys.has(key)) {
        continue;
      }
      const url = candidateUrls.get(key);
      if (url !== undefined) {
        variant.imageUrl = url;
        didFill = true;
      }
    }
    for (const key of candidateUrls.keys()) {
      fillableKeys.delete(key);
    }
  }

  return didFill ? JSON.stringify(baseVariants) : baseJson;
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
