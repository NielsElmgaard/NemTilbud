import { compareOffersForBest } from "./offer-filtering.js";
import type { OfferDto, OfferProductDto } from "./types.js";

/** An Offer compared under an Item Type, with its Product of that type. */
export interface ItemTypeComparisonEntry {
  offer: OfferDto;
  product: OfferProductDto;
}

export interface ItemTypeComparison {
  /** Offers in the viewed Offer's Unit Price unit, cheapest first. */
  comparable: ItemTypeComparisonEntry[];
  /** Offers priced per another unit, or without a Unit Price: unranked. */
  notComparable: ItemTypeComparisonEntry[];
}

/**
 * The other current Offers of an Item Type, from every Chain and Brand, to
 * compare a viewed Offer with (ADR-0011): those in the viewed Offer's Unit
 * Price unit ranked by Unit Price, then the rest by Product name.
 */
export function compareItemTypeOffers(
  offers: readonly OfferDto[],
  itemTypeId: string,
  viewedOffer: OfferDto,
): ItemTypeComparison {
  const seen = new Set<string>([viewedOffer.id]);
  const comparable: ItemTypeComparisonEntry[] = [];
  const notComparable: ItemTypeComparisonEntry[] = [];

  for (const offer of offers) {
    if (seen.has(offer.id) || offer.isUpcoming || offer.isExpired) {
      continue;
    }
    const product = offer.products.find((p) => p.itemTypeId === itemTypeId);
    if (!product) {
      continue;
    }
    seen.add(offer.id);
    const isComparable =
      viewedOffer.standardUnit !== null &&
      offer.standardUnit === viewedOffer.standardUnit &&
      offer.unitPriceMin !== null;
    (isComparable ? comparable : notComparable).push({ offer, product });
  }

  comparable.sort((a, b) => compareOffersForBest(a.offer, b.offer));
  notComparable.sort((a, b) =>
    a.product.name.localeCompare(b.product.name, "da-DK"),
  );
  return { comparable, notComparable };
}
