import { useState } from "react";
import type {
  CategoryDto,
  OfferDto,
  ProductOfferGroupDto,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  formatValidityWindow,
  getChainBadgeStyle,
} from "../format.js";
import { NextWeekWarningBadge } from "./NextWeekWarningBadge.js";
import {
  OfferCorrectionControls,
  type TargetProductOption,
} from "./OfferCorrectionControls.js";
import { PriceVerdictBadge } from "./PriceVerdictBadge.js";

export interface ProductOfferCardProps {
  group: ProductOfferGroupDto;
  onAddOfferToShoppingList?: (offer: OfferDto) => void | Promise<void>;
  shoppingListQuantitiesByOfferId?: ReadonlyMap<string, number>;
  addingOfferId?: string | null;
  onOpenHistory?: (productId: string, productName: string) => void;
  categories?: readonly CategoryDto[];
  availableTargetProducts?: readonly TargetProductOption[];
  mergeSourceProduct?: { productId: string; productName: string } | null;
  isCorrectionSubmitting?: boolean;
  onStartMerge?: (source: { productId: string; productName: string }) => void;
  onConfirmMerge?: (targetProductId: string) => Promise<void>;
  onCancelMerge?: () => void;
  onReassignCategory?: (
    productId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferCategory?: (
    offerId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferToProduct?: (
    offerId: string,
    targetProductId: string,
  ) => Promise<void>;
  onOpenCorrectionControls?: () => void;
}

export function ProductOfferCard({
  group,
  onAddOfferToShoppingList,
  shoppingListQuantitiesByOfferId,
  addingOfferId = null,
  onOpenHistory,
  categories,
  availableTargetProducts,
  mergeSourceProduct = null,
  isCorrectionSubmitting = false,
  onStartMerge,
  onConfirmMerge,
  onCancelMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
}: ProductOfferCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { bestOffer, alternativeOffers } = group;
  const priceVerdict = group.priceVerdict ?? bestOffer.priceVerdict ?? null;
  const canOpenHistory =
    Boolean(onOpenHistory) &&
    Boolean(group.productId) &&
    !group.productId.startsWith("offer:");

  const formattedUnitPrice = formatUnitPrice(
    bestOffer.unitPriceMin,
    bestOffer.unitPriceMax,
    bestOffer.standardUnit,
  );

  const altCount = alternativeOffers.length;
  const expandLabel =
    altCount === 1
      ? isExpanded
        ? "Skjul 1 andet tilbud"
        : "Vis 1 andet tilbud"
      : isExpanded
        ? `Skjul ${altCount} andre tilbud`
        : `Vis ${altCount} andre tilbud`;

  const showRawTitle =
    bestOffer.title.trim().toLowerCase() !==
    group.productName.trim().toLowerCase();

  const nextWeekWarning =
    group.nextWeekWarning ?? bestOffer.nextWeekWarning ?? null;

  return (
    <article className="offer-card">
      <div className="offer-image-wrap">
        <div className="offer-badges">
          <span
            className="chain-badge"
            style={getChainBadgeStyle(bestOffer.chainColor)}
          >
            {bestOffer.chainName}
          </span>
          {bestOffer.minBuyQuantity > 1 ? (
            <span className="multibuy-badge">
              Min. {bestOffer.minBuyQuantity} stk.
            </span>
          ) : null}
          {bestOffer.isNonFood ? (
            <span className="nonfood-badge">Nonfood</span>
          ) : null}
          {bestOffer.isUpcoming ? (
            <span className="upcoming-badge">Kommende</span>
          ) : null}
        </div>
        {bestOffer.imageUrl ? (
          <img
            className="offer-image"
            src={bestOffer.imageUrl}
            alt={bestOffer.title}
            loading="lazy"
          />
        ) : (
          <span className="offer-image-placeholder">Intet billede</span>
        )}
      </div>

      <div className="offer-body">
        <div className="offer-meta-row">
          <span className="category-pill">{group.categoryName}</span>
          {bestOffer.packSizeDisplay ? (
            <span className="pack-size">{bestOffer.packSizeDisplay}</span>
          ) : null}
        </div>

        <h3 className="offer-title">{group.productName}</h3>

        {showRawTitle ? (
          <p className="offer-raw-title">{bestOffer.title}</p>
        ) : null}

        {bestOffer.description ? (
          <p className="offer-description">{bestOffer.description}</p>
        ) : null}

        {priceVerdict ? <PriceVerdictBadge verdict={priceVerdict} /> : null}

        <div className="offer-pricing">
          <div className="offer-price-block">
            <span className="offer-price">
              {formatDanishPrice(bestOffer.totalPrice)}
            </span>
            {formattedUnitPrice ? (
              <span className="unit-price-pill">{formattedUnitPrice}</span>
            ) : null}
          </div>
          <span className="offer-validity">
            {formatValidityWindow(bestOffer.validFrom, bestOffer.validTo)}
          </span>
        </div>

        {nextWeekWarning ? (
          <NextWeekWarningBadge warning={nextWeekWarning} />
        ) : null}

        {onAddOfferToShoppingList || canOpenHistory ? (
          <div className="offer-card-actions">
            {onAddOfferToShoppingList
              ? (() => {
                  const existingQty =
                    shoppingListQuantitiesByOfferId?.get(bestOffer.id) ?? 0;
                  const isAdding = addingOfferId === bestOffer.id;
                  return (
                    <button
                      type="button"
                      className={`add-to-list-button ${
                        existingQty > 0 ? "is-on-list" : ""
                      }`}
                      disabled={isAdding}
                      onClick={() => void onAddOfferToShoppingList(bestOffer)}
                    >
                      {isAdding
                        ? "Tilføjer..."
                        : existingQty > 0
                          ? `På indkøbslisten (${existingQty}) · +1`
                          : "Tilføj til indkøbsliste"}
                    </button>
                  );
                })()
              : null}
            {canOpenHistory ? (
              <button
                type="button"
                className="history-action-button"
                aria-label={`Prishistorik for ${group.productName}`}
                onClick={() =>
                  onOpenHistory?.(group.productId, group.productName)
                }
              >
                Prishistorik
              </button>
            ) : null}
          </div>
        ) : null}

        {altCount > 0 ? (
          <div className="alternatives-section">
            <button
              type="button"
              className="alternatives-toggle"
              aria-expanded={isExpanded}
              onClick={() => setIsExpanded((prev) => !prev)}
            >
              <span>{expandLabel}</span>
              <span aria-hidden="true">{isExpanded ? "▲" : "▼"}</span>
            </button>

            {isExpanded ? (
              <ul className="alternatives-list">
                {alternativeOffers.map((alt) => {
                  const altUnitPrice = formatUnitPrice(
                    alt.unitPriceMin,
                    alt.unitPriceMax,
                    alt.standardUnit,
                  );
                  const altExistingQty =
                    shoppingListQuantitiesByOfferId?.get(alt.id) ?? 0;
                  const altIsAdding = addingOfferId === alt.id;
                  return (
                    <li key={alt.id} className="alternative-item">
                      <div className="alternative-top">
                        <span
                          className="chain-badge chain-badge-sm"
                          style={getChainBadgeStyle(alt.chainColor)}
                        >
                          {alt.chainName}
                        </span>
                        <span className="alternative-price">
                          {formatDanishPrice(alt.totalPrice)}
                        </span>
                      </div>
                      <div className="alternative-details">
                        {altUnitPrice ? (
                          <span className="alternative-unit-price">
                            {altUnitPrice}
                          </span>
                        ) : null}
                        {alt.packSizeDisplay ? (
                          <span className="alternative-pack">
                            {alt.packSizeDisplay}
                          </span>
                        ) : null}
                        {alt.minBuyQuantity > 1 ? (
                          <span className="multibuy-badge multibuy-badge-sm">
                            Min. {alt.minBuyQuantity} stk.
                          </span>
                        ) : null}
                      </div>
                      <div className="alternative-footer">
                        <span className="alternative-validity">
                          {formatValidityWindow(alt.validFrom, alt.validTo)}
                        </span>
                        {onAddOfferToShoppingList ? (
                          <button
                            type="button"
                            className={`add-to-list-button add-to-list-button-sm ${
                              altExistingQty > 0 ? "is-on-list" : ""
                            }`}
                            disabled={altIsAdding}
                            onClick={() => void onAddOfferToShoppingList(alt)}
                          >
                            {altIsAdding
                              ? "Tilføjer..."
                              : altExistingQty > 0
                                ? `På liste (${altExistingQty}) · +1`
                                : "Tilføj til indkøbsliste"}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}

        {onStartMerge &&
        onConfirmMerge &&
        onCancelMerge &&
        onReassignCategory &&
        onReassignOfferToProduct ? (
          <OfferCorrectionControls
            group={group}
            categories={categories ?? []}
            availableTargetProducts={availableTargetProducts ?? []}
            mergeSourceProduct={mergeSourceProduct}
            isSubmitting={isCorrectionSubmitting}
            onStartMerge={onStartMerge}
            onConfirmMerge={onConfirmMerge}
            onCancelMerge={onCancelMerge}
            onReassignCategory={onReassignCategory}
            onReassignOfferCategory={onReassignOfferCategory}
            onReassignOfferToProduct={onReassignOfferToProduct}
            onOpenCorrectionControls={onOpenCorrectionControls}
          />
        ) : null}
      </div>
    </article>
  );
}
