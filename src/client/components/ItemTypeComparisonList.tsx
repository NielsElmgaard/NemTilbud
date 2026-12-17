import { useMemo } from "react";
import {
  compareItemTypeOffers,
  type ItemTypeComparison,
  type ItemTypeComparisonEntry,
} from "../../shared/item-type-comparison.js";
import type {
  OfferDto,
  OfferProductDto,
  StandardUnit,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  getChainBadgeStyle,
} from "../format.js";

function ComparisonRows({
  label,
  entries,
}: {
  label: string;
  entries: readonly ItemTypeComparisonEntry[];
}) {
  return (
    <ul className="item-type-comparison-list" aria-label={label}>
      {entries.map(({ offer, product }) => {
        const unitPrice = formatUnitPrice(
          offer.unitPriceMin,
          offer.unitPriceMax,
          offer.standardUnit,
        );
        return (
          <li key={offer.id} className="item-type-comparison-item">
            <div className="item-type-comparison-offer">
              <p className="item-type-comparison-title">{product.name}</p>
              <div className="alternative-top">
                <span
                  className="chain-badge chain-badge-sm"
                  style={getChainBadgeStyle(offer.chainColor)}
                >
                  {offer.chainName}
                </span>
                <span className="alternative-price">
                  {formatDanishPrice(offer.totalPrice)}
                </span>
              </div>
              <div className="alternative-details">
                {unitPrice ? (
                  <span className="alternative-unit-price">{unitPrice}</span>
                ) : null}
                {offer.packSizeDisplay ? (
                  <span className="alternative-pack">
                    {offer.packSizeDisplay}
                  </span>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The other current Offers of an Item Type (ADR-0011): those in the viewed
 * Offer's unit ranked by Unit Price, then those priced per another unit,
 * unranked and marked as not comparable.
 */
export function ItemTypeComparisonList({
  itemTypeName,
  unit,
  comparison: { comparable, notComparable },
}: {
  itemTypeName: string;
  /** The viewed Offer's Unit Price unit. */
  unit: StandardUnit | null;
  comparison: ItemTypeComparison;
}) {
  if (comparable.length === 0 && notComparable.length === 0) {
    return (
      <p className="item-type-comparison-empty">
        Ingen andre {itemTypeName.toLowerCase()} på tilbud lige nu.
      </p>
    );
  }

  return (
    <div className="item-type-comparison">
      {comparable.length > 0 ? (
        <ComparisonRows label={`Pris pr. ${unit}`} entries={comparable} />
      ) : null}
      {notComparable.length > 0 ? (
        <>
          <p className="item-type-comparison-note" aria-hidden="true">
            Kan ikke sammenlignes (anden enhed)
          </p>
          <ComparisonRows
            label="Kan ikke sammenlignes (anden enhed)"
            entries={notComparable}
          />
        </>
      ) : null}
    </div>
  );
}

/**
 * An Offer compared with the other current Offers of its Product's Item Type
 * (ADR-0011), or null when the Product has no Item Type.
 */
export function useItemTypeComparison(
  currentOffers: readonly OfferDto[],
  product: OfferProductDto | undefined,
  offer: OfferDto,
): { itemTypeName: string; comparison: ItemTypeComparison } | null {
  const itemTypeId = product?.itemTypeId ?? null;
  const itemTypeName = product?.itemTypeName ?? null;
  return useMemo(
    () =>
      itemTypeId && itemTypeName
        ? {
            itemTypeName,
            comparison: compareItemTypeOffers(currentOffers, itemTypeId, offer),
          }
        : null,
    [currentOffers, itemTypeId, itemTypeName, offer],
  );
}

/** The number of Offers an Item Type comparison lists. */
export function itemTypeComparisonCount(comparison: ItemTypeComparison): number {
  return comparison.comparable.length + comparison.notComparable.length;
}
