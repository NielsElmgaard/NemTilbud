import { memo, useCallback, type MouseEvent } from "react";
import type {
  NextWeekWarningDto,
  OfferDto,
  PriceVerdictDto,
  ProductOfferGroupDto,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatSignedPercent,
  formatUnitPrice,
} from "../format.js";

export type OfferCardSignal =
  | {
      kind: "next_week_product";
      label: "Vent · billigere snart";
    }
  | {
      kind: "verdict";
      status: "great" | "good";
      label: "Skarpt tilbud" | "Godt tilbud";
      percentText: string | null;
    };

/**
 * Resolves the single prioritized signal shown on a default Offer card:
 * Product-level Next-Week Warning > positive Price Verdict (great/good) > none.
 */
export function resolveOfferCardSignal(
  nextWeekWarning: NextWeekWarningDto | null | undefined,
  priceVerdict: PriceVerdictDto | null | undefined,
): OfferCardSignal | null {
  if (nextWeekWarning?.kind === "product") {
    return {
      kind: "next_week_product",
      label: "Vent · billigere snart",
    };
  }
  if (
    priceVerdict &&
    (priceVerdict.status === "great" || priceVerdict.status === "good")
  ) {
    return {
      kind: "verdict",
      status: priceVerdict.status,
      label:
        priceVerdict.status === "great" ? "Skarpt tilbud" : "Godt tilbud",
      percentText:
        priceVerdict.deltaPercent !== null
          ? formatSignedPercent(priceVerdict.deltaPercent)
          : null,
    };
  }
  return null;
}

export interface ProductOfferCardProps {
  group: ProductOfferGroupDto;
  onOpenDetail?: (group: ProductOfferGroupDto) => void;
  onAddOfferToShoppingList?: (offer: OfferDto) => void | Promise<void>;
  shoppingListQuantitiesByOfferId?: ReadonlyMap<string, number>;
  addingOfferId?: string | null;
  mergeSourceProduct?: { productId: string; productName: string } | null;
  isCorrectionSubmitting?: boolean;
  onConfirmMerge?: (targetProductId: string) => Promise<void>;
}

/**
 * Distilled horizontal Offer card capped at 5 default data points:
 * (1) thumbnail + Product name, (2) calm metadata line, (3) total + Unit Price,
 * (4) at most 1 prioritized signal, and (5) one >= 44x44 px Shopping List or merge action.
 */
export const ProductOfferCard = memo(function ProductOfferCard({
  group,
  onOpenDetail,
  onAddOfferToShoppingList,
  shoppingListQuantitiesByOfferId,
  addingOfferId = null,
  mergeSourceProduct = null,
  isCorrectionSubmitting = false,
  onConfirmMerge,
}: ProductOfferCardProps) {
  const { bestOffer, alternativeOffers } = group;
  const priceVerdict = group.priceVerdict ?? bestOffer.priceVerdict ?? null;
  const nextWeekWarning =
    group.nextWeekWarning ?? bestOffer.nextWeekWarning ?? null;
  const signal = resolveOfferCardSignal(nextWeekWarning, priceVerdict);

  const hasCanonicalProduct =
    Boolean(group.productId) && !group.productId.startsWith("offer:");

  const formattedUnitPrice = formatUnitPrice(
    bestOffer.unitPriceMin,
    bestOffer.unitPriceMax,
    bestOffer.standardUnit,
  );

  const altCount = alternativeOffers.length;
  const isMergeMode = mergeSourceProduct !== null;
  const isMergeSource = mergeSourceProduct?.productId === group.productId;
  const isMergeCandidate =
    hasCanonicalProduct &&
    isMergeMode &&
    mergeSourceProduct.productId !== group.productId;

  const bestOfferQty = shoppingListQuantitiesByOfferId?.get(bestOffer.id) ?? 0;
  const isAddingBestOffer = addingOfferId === bestOffer.id;

  const handleOpenDetail = useCallback(() => {
    if (isMergeMode) {
      return;
    }
    onOpenDetail?.(group);
  }, [group, isMergeMode, onOpenDetail]);

  const handleCardClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (isMergeMode) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, a, input, select")) {
        return;
      }
      onOpenDetail?.(group);
    },
    [group, isMergeMode, onOpenDetail],
  );

  const handleTriggerClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      handleOpenDetail();
    },
    [handleOpenDetail],
  );

  const handleAddBestOfferClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      void onAddOfferToShoppingList?.(bestOffer);
    },
    [bestOffer, onAddOfferToShoppingList],
  );

  const handleConfirmMergeClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      void onConfirmMerge?.(group.productId);
    },
    [group.productId, onConfirmMerge],
  );

  const addButtonLabel =
    bestOfferQty > 0
      ? `På indkøbslisten (${bestOfferQty}) · tilføj ${group.productName} til indkøbsliste`
      : `Tilføj ${group.productName} til indkøbsliste`;

  return (
    <article
      className={`offer-card${isMergeSource ? " is-merge-source" : ""}${
        isMergeMode ? " is-merge-mode" : ""
      }`}
      aria-current={isMergeSource ? "true" : undefined}
      onClick={handleCardClick}
    >
      <div className="offer-card-thumb">
        {bestOffer.imageUrl ? (
          <img
            className="offer-card-image"
            src={bestOffer.imageUrl}
            alt={group.productName}
            loading="lazy"
          />
        ) : (
          <svg
            className="offer-card-placeholder-icon"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
            <line x1="7" y1="7" x2="7.01" y2="7" />
          </svg>
        )}
      </div>

      <div className="offer-card-main">
        <h3 className="offer-title">
          <button
            type="button"
            className="offer-card-trigger"
            disabled={isMergeMode}
            onClick={handleTriggerClick}
          >
            {group.productName}
          </button>
        </h3>

        <div className="offer-card-meta">
          <span className="offer-chain-meta">
            <span
              className="chain-dot"
              style={{ backgroundColor: bestOffer.chainColor }}
              aria-hidden="true"
            />
            <span>{bestOffer.chainName}</span>
          </span>
          {bestOffer.packSizeDisplay ? (
            <span className="pack-size">{bestOffer.packSizeDisplay}</span>
          ) : null}
          {bestOffer.minBuyQuantity > 1 ? (
            <span className="multibuy-badge multibuy-badge-sm">
              Min. {bestOffer.minBuyQuantity} stk.
            </span>
          ) : null}
          {altCount > 0 ? (
            <span className="offer-alt-count">
              +{altCount} {altCount === 1 ? "kæde" : "kæder"}
            </span>
          ) : null}
        </div>

        <div className="offer-card-price-row">
          <span className="offer-price">
            {formatDanishPrice(bestOffer.totalPrice)}
          </span>
          {formattedUnitPrice ? (
            <span className="unit-price-pill">{formattedUnitPrice}</span>
          ) : null}
        </div>

        {signal ? (
          <div className="offer-card-signal-slot">
            {signal.kind === "next_week_product" ? (
              <span
                className="offer-signal offer-signal--warning"
                data-signal-kind="next-week-product"
              >
                {signal.label}
              </span>
            ) : (
              <span
                className={`offer-signal offer-signal--${signal.status}`}
                data-signal-kind={signal.status}
              >
                <span>{signal.label}</span>
                {signal.percentText ? (
                  <span className="offer-signal-percent">
                    {signal.percentText}
                  </span>
                ) : null}
              </span>
            )}
          </div>
        ) : null}
      </div>

      <div className="offer-card-action">
        {isMergeMode ? (
          isMergeSource ? (
            <span className="merge-source-pill">Valgt</span>
          ) : isMergeCandidate ? (
            <button
              type="button"
              className="merge-target-button"
              onClick={handleConfirmMergeClick}
              disabled={isCorrectionSubmitting}
            >
              Sammensmelt
            </button>
          ) : null
        ) : onAddOfferToShoppingList ? (
          <button
            type="button"
            className={`offer-add-button${bestOfferQty > 0 ? " is-on-list" : ""}`}
            aria-label={addButtonLabel}
            disabled={isAddingBestOffer}
            onClick={handleAddBestOfferClick}
          >
            {bestOfferQty > 0 ? (
              <span className="offer-add-count">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>{bestOfferQty}</span>
              </span>
            ) : (
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            )}
          </button>
        ) : null}
      </div>
    </article>
  );
});
