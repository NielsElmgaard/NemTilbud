import { isProductGroupKey } from "../shared/offer-filtering.js";
import type {
  ProductOfferGroupDto,
  ProductSummaryDto,
} from "../shared/types.js";

export interface MergedProductOption {
  productId: string;
  productName: string;
  brand: string | null;
  categoryName: string;
}

/**
 * Merge canonical Products with non-ephemeral ProductOfferGroups and sort alphabetically in Danish.
 */
export function buildMergedProductOptions(
  products: readonly ProductSummaryDto[],
  offerGroups: readonly ProductOfferGroupDto[],
): MergedProductOption[] {
  const byId = new Map<string, MergedProductOption>();
  for (const product of products) {
    byId.set(product.id, {
      productId: product.id,
      productName: product.name,
      brand: product.brand,
      categoryName: product.categoryName,
    });
  }
  for (const group of offerGroups) {
    if (isProductGroupKey(group.productId) && !byId.has(group.productId)) {
      byId.set(group.productId, {
        productId: group.productId,
        productName: group.productName,
        brand: group.brand,
        categoryName: group.categoryName,
      });
    }
  }
  return [...byId.values()].sort((a, b) =>
    a.productName.localeCompare(b.productName, "da-DK"),
  );
}
