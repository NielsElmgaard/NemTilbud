/**
 * A Unit Price and the pack size it is for: an Offer's, or those of one
 * Product in it. The standard unit is always the Offer's.
 */
export interface UnitPriceValues {
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  packSizeDisplay: string | null;
}

/**
 * The Unit Price and pack size of a Product in an Offer (ADR-0012): the
 * link's own when it has a Unit Price, otherwise the Offer's. The values are
 * chosen together, so a pack size never stands beside another's Unit Price.
 */
export function productUnitPrice(
  offer: UnitPriceValues,
  link: Partial<UnitPriceValues> | null | undefined,
): UnitPriceValues {
  const { unitPriceMin, unitPriceMax, packSizeDisplay } =
    link?.unitPriceMin != null ? link : offer;
  return {
    unitPriceMin: unitPriceMin ?? null,
    unitPriceMax: unitPriceMax ?? null,
    packSizeDisplay: packSizeDisplay ?? null,
  };
}
