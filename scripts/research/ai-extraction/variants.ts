/** Issue #90: the two AI variants of Product matching, behind the OfferClassifier seam. */
import {
  type BrandEntry,
  DeterministicOfferClassifier,
  extractBrand,
  KNOWN_BRANDS,
  type OfferClassificationInput,
  type OfferClassificationResult,
  type OfferClassifier,
  slugifyDanish,
  tokenizeNormalized,
} from "../../../src/server/matching/offer-classifier.js";
import type { ExtractedFields, ExtractionInput } from "./extraction.js";

export interface ProposedBrand {
  name: string;
  count: number;
}

/** The Brands the model found that the fixed list does not know, most used first. */
export function proposedBrands(
  brands: readonly (string | null)[],
): ProposedBrand[] {
  const spellings = new Map<string, Map<string, number>>();
  for (const brand of brands) {
    if (!brand || extractBrand(brand).brand !== null) continue;
    const slug = slugifyDanish(brand);
    if (!slug) continue;
    const counts = spellings.get(slug) ?? new Map<string, number>();
    counts.set(brand, (counts.get(brand) ?? 0) + 1);
    spellings.set(slug, counts);
  }
  return [...spellings.values()]
    .map((counts) => {
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      return {
        name: ranked[0]![0],
        count: ranked.reduce((sum, [, count]) => sum + count, 0),
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "da"));
}

/**
 * Runs `action` with the proposed Brands on the fixed list, after the known
 * ones and the longest first, and takes them off again.
 */
export function withBrands<T>(
  brands: readonly ProposedBrand[],
  action: () => T,
): T {
  const list = KNOWN_BRANDS as BrandEntry[];
  const originalLength = list.length;
  list.push(
    ...[...brands]
      .sort((a, b) => b.name.length - a.name.length)
      .map(({ name }) => ({ canonical: name, aliases: [name.toLowerCase()] })),
  );
  try {
    return action();
  } finally {
    list.length = originalLength;
  }
}

/** The Product key of the model's fields alone; word order does not matter. */
export function fieldsKey(fields: ExtractedFields): string {
  const tokens = tokenizeNormalized(
    `${fields.itemText} ${fields.variant ?? ""}`,
  )
    .map(slugifyDanish)
    .filter(Boolean);
  return [slugifyDanish(fields.brand ?? ""), ...[...new Set(tokens)].sort()]
    .filter(Boolean)
    .join("-");
}

/** Matches on {@link fieldsKey} only; the Category still comes from the rules. */
export class AiFieldsClassifier implements OfferClassifier {
  private readonly rules = new DeterministicOfferClassifier();

  constructor(
    private readonly lookup: (input: ExtractionInput) => ExtractedFields | null,
  ) {}

  classify(input: OfferClassificationInput): OfferClassificationResult {
    const byRules = this.rules.classify({ ...input, existingProducts: [] });
    const fields = this.lookup({
      text: input.title,
      description: input.description,
      chain: input.chainId,
    });
    // A failed extraction gets a key of its own, so it never counts as a merge.
    const normalizedKey = fields
      ? fieldsKey(fields)
      : `failed-${input.chainId}-${slugifyDanish(`${input.title} ${input.description ?? ""}`)}`;
    const existing = input.existingProducts.find(
      (product) => product.normalizedKey === normalizedKey,
    );
    return {
      ...byRules,
      productId: existing?.id ?? `prod:${normalizedKey}`,
      productName:
        existing?.name ??
        [fields?.brand, fields?.itemText, fields?.variant]
          .filter(Boolean)
          .join(" "),
      normalizedKey,
      brand: fields?.brand ?? null,
      matchedExistingProduct: existing !== undefined,
    };
  }
}
