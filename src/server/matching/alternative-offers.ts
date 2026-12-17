import {
  expandEllipticalCompounds,
  type OfferClassificationInput,
  type OfferClassificationResult,
  type OfferClassifier,
  extractBrand,
  isMultiItemOffer,
  stripTitlePackSizes,
  tokenizeNormalized,
} from "./offer-classifier.js";

const ELLER_SEPARATOR = /\s+eller\s+/i;
const ALTERNATIVE_SEPARATOR = /\s*,\s*|\s+eller\s+/i;
/** "med eller uden" qualifies one item; it does not list alternatives. */
const MED_ELLER_UDEN = /\bmed\s+eller\s+uden\b/gi;
const KEPT_SPACE = "\u0001";

function hasItemText(text: string): boolean {
  return tokenizeNormalized(text).length > 0;
}

/**
 * The titles of the alternatives an Alternative Offer's Circular title lists
 * (ADR-0010, GLOSSARY.md), each to be classified as an Offer with that title
 * would be. A title that lists no alternatives, and the "eller" composite of
 * a Multi-item Offer, give the title alone.
 *
 * The title is split on "," and "eller" once elliptical compounds are
 * expanded. An alternative without a known Brand inherits the Brand of the
 * alternative before it, unless it starts with a capital letter in a title
 * that is not all capitals: there the capital marks a Brand we do not know.
 * An alternative that is only a known Brand takes the item type of the last
 * alternative, when that has a known Brand to tell its item type apart.
 */
export function alternativeTitles(
  title: string,
  description: string | null,
): string[] {
  if (isMultiItemOffer(title, description)) {
    return [title];
  }
  const text = expandEllipticalCompounds(stripTitlePackSizes(title)).replace(
    MED_ELLER_UDEN,
    (phrase) => phrase.replace(/\s+/g, KEPT_SPACE),
  );
  if (!ELLER_SEPARATOR.test(text)) {
    return [title];
  }
  const parts = text
    .split(ALTERNATIVE_SEPARATOR)
    .map((part) => part.replaceAll(KEPT_SPACE, " ").trim())
    .filter((part) => extractBrand(part).brand !== null || hasItemText(part));
  if (parts.length < 2) {
    return [title];
  }

  const isAllCapitals = !/\p{Ll}/u.test(title);
  const last = extractBrand(parts[parts.length - 1]!);
  const lastItemType =
    last.brand !== null && hasItemText(last.remainder) ? last.remainder : null;

  let previousBrand: string | null = null;
  return parts.map((part, index) => {
    const own = extractBrand(part);
    if (own.brand !== null) {
      previousBrand = own.brand;
      const isBrandOnly = !hasItemText(own.remainder);
      return isBrandOnly && lastItemType && index < parts.length - 1
        ? `${part} ${lastItemType}`
        : part;
    }
    const marksUnknownBrand = !isAllCapitals && /^\p{Lu}/u.test(part);
    if (previousBrand === null || marksUnknownBrand) {
      previousBrand = null;
      return part;
    }
    return `${previousBrand} ${part}`;
  });
}

/** One alternative of an Offer and the Product it was classified to. */
export interface ClassifiedAlternative {
  title: string;
  classification: OfferClassificationResult;
}

/**
 * Classifies each alternative of an Offer (see {@link alternativeTitles}) as
 * an Offer with that title would be: same key, Category and fuzzy matching.
 * A later alternative can match the Product an earlier one creates. An Offer
 * that lists no alternatives gives itself alone.
 */
export function classifyAlternatives(
  classifier: OfferClassifier,
  input: OfferClassificationInput,
): ClassifiedAlternative[] {
  const existingProducts = [...input.existingProducts];
  return alternativeTitles(input.title, input.description).map((title) => {
    const classification = classifier.classify({
      ...input,
      title,
      existingProducts,
    });
    if (!existingProducts.some((p) => p.id === classification.productId)) {
      existingProducts.push({
        id: classification.productId,
        name: classification.productName,
        normalizedKey: classification.normalizedKey,
        brand: classification.brand,
        categoryId: classification.categoryId,
      });
    }
    return { title, classification };
  });
}
