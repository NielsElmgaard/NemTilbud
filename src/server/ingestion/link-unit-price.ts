import type { UnitPriceValues } from "../../shared/product-unit-price.js";
import { offerProductTitles } from "../alias-rules/alias-rule-offer-classifier.js";
import type { PersistedAliasRuleRecord } from "../alias-rules/alias-rules-service.js";
import { classifyAlternatives } from "../matching/alternative-offers.js";
import {
  type CategoryReference,
  type ExistingProductCandidate,
  extractBrand,
  type OfferClassifier,
} from "../matching/offer-classifier.js";
import {
  type PackSize,
  unitPriceForPackSizes,
} from "../normalization/unit-price.js";
import { parseRawQuantity } from "./offer-deduplication.js";
import type { OfferVariant, VariantUnit } from "./offer-variant-source.js";
import { parseStoredVariants, type StoredVariantsJson } from "./offer-variants.js";

/** An Offer's stored values, as its link Unit Prices are derived from them. */
export interface LinkUnitPriceOffer {
  chainId: string;
  title: string;
  description: string | null;
  /** The primary price (ADR-0009). */
  totalPrice: number;
  isNonFood: boolean;
  listedInNonFoodCircular: boolean;
  productIds: readonly string[];
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: string | null;
  packSizeDisplay: string | null;
  rawQuantityJson: string | null;
  variantsJson: StoredVariantsJson;
}

export interface LinkUnitPriceContext {
  /** Applies the Alias Rules. */
  classifier: OfferClassifier;
  aliasRules: readonly PersistedAliasRuleRecord[];
  categories: readonly CategoryReference[];
  /** Every Product, those the Offer's own alternatives created included. */
  products: readonly ExistingProductCandidate[];
}

const UNIT_SYMBOLS: Record<VariantUnit, string> = {
  gram: "g",
  kilogram: "kg",
  milliliter: "ml",
  centiliter: "cl",
  liter: "l",
  piece: "stk",
};

/** Rounding of a pack size or a printed Unit Price. */
const RELATIVE_TOLERANCE = 0.01;
const UNIT_PRICE_TOLERANCE = 0.01;

/**
 * The Unit Price and pack size of each of an Alternative Offer's Products
 * that variants give one, by Product id (ADR-0012). A Product left out has
 * the Offer's. Derived from stored values only, so sync and backfill agree.
 */
export function deriveLinkUnitPrices(
  offer: LinkUnitPriceOffer,
  context: LinkUnitPriceContext,
): Map<string, UnitPriceValues> {
  const result = new Map<string, UnitPriceValues>();
  if (new Set(offer.productIds).size < 2) {
    return result;
  }
  const variants = parseStoredVariants(offer.variantsJson);
  if (variants.length === 0) {
    return result;
  }

  for (const [productId, sizes] of assignPackSizes(offer, variants, context)) {
    const own = unitPriceForPackSizes(
      {
        title: offer.title,
        description: offer.description,
        totalPrice: offer.totalPrice,
        rawQuantity: parseRawQuantity(offer.rawQuantityJson),
        isNonFood: offer.isNonFood,
      },
      sizes,
      RELATIVE_TOLERANCE,
    );
    if (
      own &&
      own.standardUnit === offer.standardUnit &&
      isWithinOfferRange(own, offer)
    ) {
      const { unitPriceMin, unitPriceMax, packSizeDisplay } = own;
      result.set(productId, { unitPriceMin, unitPriceMax, packSizeDisplay });
    }
  }
  return result;
}

/** Catches weight and pack-count errors that the size check misses. */
function isWithinOfferRange(
  own: { unitPriceMin: number; unitPriceMax: number },
  offer: LinkUnitPriceOffer,
): boolean {
  if (offer.unitPriceMin === null) {
    return false;
  }
  const offerMax = offer.unitPriceMax ?? offer.unitPriceMin;
  return (
    own.unitPriceMin >=
      offer.unitPriceMin * (1 - RELATIVE_TOLERANCE) - UNIT_PRICE_TOLERANCE &&
    own.unitPriceMax <= offerMax * (1 + RELATIVE_TOLERANCE) + UNIT_PRICE_TOLERANCE
  );
}

/** The sizes of the variants assigned to each of the Offer's Products. */
function assignPackSizes(
  offer: LinkUnitPriceOffer,
  variants: readonly OfferVariant[],
  context: LinkUnitPriceContext,
): Map<string, PackSize[]> {
  const sizesByName = new Map<string, PackSize[]>();
  for (const { name, size, unit } of variants) {
    if (size !== null && unit !== null) {
      const sizes = sizesByName.get(name) ?? [];
      sizes.push({ size, unitSymbol: UNIT_SYMBOLS[unit] });
      sizesByName.set(name, sizes);
    }
  }

  const alternativeBrands = new Set(
    offerProductTitles(
      context.aliasRules,
      offer.title,
      offer.description,
      context.products,
    ).flatMap((title) => extractBrand(title).brand ?? []),
  );
  const sizesByProductId = new Map<string, PackSize[]>();
  for (const [name, sizes] of sizesByName) {
    const productId = matchAlternative(offer, name, alternativeBrands, context);
    if (productId !== null) {
      sizesByProductId.set(productId, [
        ...(sizesByProductId.get(productId) ?? []),
        ...sizes,
      ]);
    }
  }
  return sizesByProductId;
}

/**
 * The one linked Product a variant's name is classified to, as the text of an
 * alternative is, or null for none or several. A name without a known Brand
 * is also tried with each alternative's Brand.
 */
function matchAlternative(
  offer: LinkUnitPriceOffer,
  variantName: string,
  alternativeBrands: ReadonlySet<string>,
  context: LinkUnitPriceContext,
): string | null {
  const titles =
    extractBrand(variantName).brand === null
      ? [
          variantName,
          ...[...alternativeBrands].map((brand) => `${brand} ${variantName}`),
        ]
      : [variantName];
  const matched = new Set<string>();
  for (const title of titles) {
    // One title per call, so no attempt matches a Product another one named.
    const [{ classification }] = classifyAlternatives(
      context.classifier,
      {
        title: offer.title,
        description: offer.description,
        isNonFood: offer.listedInNonFoodCircular,
        chainId: offer.chainId,
        existingProducts: context.products,
        categories: context.categories,
      },
      [title],
    ) as [ReturnType<typeof classifyAlternatives>[number]];
    if (offer.productIds.includes(classification.productId)) {
      matched.add(classification.productId);
    }
  }
  return matched.size === 1 ? [...matched][0]! : null;
}
