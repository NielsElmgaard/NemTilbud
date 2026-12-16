import {
  classifyCategoryFromOfferText,
  isNonFoodCategory,
  NONFOOD_CATEGORY_ID,
} from "./offer-classifier.js";

export interface NonFoodResolutionInput {
  title: string;
  description: string | null;
  /** The Offer, or any duplicate merged into it, is listed in a Non-food Circular. */
  listedInNonFoodCircular: boolean;
  /** The Category the (Alias Rule aware) classifier chose. */
  classifiedCategoryId: string;
  /** A user Category reassignment Alias Rule targets this Offer or its Product. */
  hasCategoryOverride: boolean;
  validCategoryIds: ReadonlySet<string>;
}

export interface NonFoodResolution {
  categoryId: string;
  isNonFood: boolean;
}

/**
 * The single non-food rule shared by Sync, duplicate reconciliation and
 * backfill (ADR-0008, #75): an Offer listed in a Non-food Circular is non-food
 * unless its own text places it in a food Category or a Category reassignment
 * Alias Rule says otherwise. Any other Offer keeps the classified Category.
 */
export function resolveOfferNonFood(
  input: NonFoodResolutionInput,
): NonFoodResolution {
  if (input.listedInNonFoodCircular && !input.hasCategoryOverride) {
    const categoryId =
      classifyCategoryFromOfferText(
        input.title,
        input.description,
        input.validCategoryIds,
      ) ?? NONFOOD_CATEGORY_ID;
    return { categoryId, isNonFood: isNonFoodCategory(categoryId) };
  }
  return {
    categoryId: input.classifiedCategoryId,
    isNonFood: isNonFoodCategory(input.classifiedCategoryId),
  };
}
