import type {
  AliasRuleMatchScope,
  AliasRuleType,
} from "../../shared/types.js";
import {
  classifyInputCategory,
  computeOfferNormalizedKey,
  type OfferClassificationInput,
  offerIdentityText,
} from "../matching/offer-classifier.js";

export interface PersistedAliasRuleRecord {
  id: number;
  ruleType: AliasRuleType;
  matchScope: AliasRuleMatchScope;
  matchKey: string;
  extraMatchKeys: string[];
  sourceLabel: string;
  sourceProductId: string | null;
  targetProductId: string | null;
  targetCategoryId: string | null;
  targetItemTypeId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function normalizeAliasTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

/** The key title-scoped Alias Rules match an Offer by. */
export function offerAliasTitleKey(
  title: string,
  description: string | null,
): string {
  return normalizeAliasTitle(offerIdentityText(title, description));
}

/** The keys Alias Rules match an Offer, or one alternative of it, by. */
export interface OfferAliasKeys {
  titleKey: string;
  productKey: string;
}

/**
 * The keys of an Offer or alternative as it is classified, its inherited
 * Category included. The classifier looks these keys up, and a Product merge
 * stores them for the alternatives linked to the merged-away Product.
 */
export function offerAliasKeys(input: OfferClassificationInput): OfferAliasKeys {
  return {
    titleKey: offerAliasTitleKey(input.title, input.description),
    productKey: computeOfferNormalizedKey(
      input.title,
      input.description,
      classifyInputCategory(input),
    ).normalizedKey,
  };
}
