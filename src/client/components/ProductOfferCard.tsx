import { memo, useCallback, useState } from "react";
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

const EMPTY_CATEGORIES: readonly CategoryDto[] = [];
const EMPTY_TARGET_PRODUCTS: readonly TargetProductOption[] = [];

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

/** Memoized Product card rendering best Offer, expandable alternatives, and lazy Alias Rule controls. */
export const ProductOfferCard = memo(function ProductOfferCard({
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
  const [isCorrectionOpen, setIsCorrectionOpen] = useState(false);
  const { bestOffer, alternativeOffers } = group;
  const priceVerdict = group.priceVerdict ?? bestOffer.priceVerdict ?? null;
  const hasCanonicalProduct =
    Boolean(group.productId) && !group.productId.startsWith("offer:");
  const canOpenHistory = Boolean(onOpenHistory) && hasCanonicalProduct;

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

  const targetProducts = availableTargetProducts ?? EMPTY_TARGET_PRODUCTS;
  const resolvedCategories = categories ?? EMPTY_CATEGORIES;
  const hasCorrectionHandlers = Boolean(
    onStartMerge &&
      onConfirmMerge &&
      onCancelMerge &&
      onReassignCategory &&
      onReassignOfferToProduct,
  );
  // Short-circuits on the first non-self product without filtering the catalog on closed cards.
  const hasOtherTargetProducts = targetProducts.some(
    (p) => p.productId !== group.productId,
  );
  const canOpenCorrectionEditor =
    (resolvedCategories.length > 0 &&
      (hasCanonicalProduct || Boolean(onReassignOfferCategory))) ||
    hasOtherTargetProducts;

  const isMergeSource = mergeSourceProduct?.productId === group.productId;
  const isMergeCandidate =
    hasCanonicalProduct &&
    mergeSourceProduct !== null &&
    mergeSourceProduct.productId !== group.productId;

  const handleToggleExpanded = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, []);

  const handleToggleCorrection = useCallback(() => {
    setIsCorrectionOpen((prev) => {
      const next = !prev;
      if (next) {
        onOpenCorrectionControls?.();
      }
      return next;
    });
  }, [onOpenCorrectionControls]);

  const handleCloseCorrection = useCallback(() => {
    setIsCorrectionOpen(false);
  }, []);

  const handleStartMergeClick = useCallback(() => {
    setIsCorrectionOpen(false);
    onStartMerge?.({
      productId: group.productId,
      productName: group.productName,
    });
  }, [group.productId, group.productName, onStartMerge]);

  const handleConfirmMergeClick = useCallback(() => {
    void onConfirmMerge?.(group.productId);
  }, [group.productId, onConfirmMerge]);

  const handleOpenHistoryClick = useCallback(() => {
    onOpenHistory?.(group.productId, group.productName);
  }, [group.productId, group.productName, onOpenHistory]);

  const handleAddBestOfferClick = useCallback(() => {
    void onAddOfferToShoppingList?.(bestOffer);
  }, [bestOffer, onAddOfferToShoppingList]);

  const bestOfferQty = shoppingListQuantitiesByOfferId?.get(bestOffer.id) ?? 0;
  const isAddingBestOffer = addingOfferId === bestOffer.id;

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
            {onAddOfferToShoppingList ? (
              <button
                type="button"
                className={`add-to-list-button ${
                  bestOfferQty > 0 ? "is-on-list" : ""
                }`}
                disabled={isAddingBestOffer}
                onClick={handleAddBestOfferClick}
              >
                {isAddingBestOffer
                  ? "Tilføjer..."
                  : bestOfferQty > 0
                    ? `På indkøbslisten (${bestOfferQty}) · +1`
                    : "Tilføj til indkøbsliste"}
              </button>
            ) : null}
            {canOpenHistory ? (
              <button
                type="button"
                className="history-action-button"
                aria-label={`Prishistorik for ${group.productName}`}
                onClick={handleOpenHistoryClick}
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
              onClick={handleToggleExpanded}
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

        {hasCorrectionHandlers ? (
          <div className="correction-controls">
            {isMergeSource ? (
              <div className="correction-actions">
                <span className="merge-source-pill">
                  Valgt til sammensmeltning
                </span>
                <button
                  type="button"
                  className="correction-button"
                  onClick={onCancelMerge}
                  disabled={isCorrectionSubmitting}
                >
                  Annuller
                </button>
              </div>
            ) : isMergeCandidate ? (
              <div className="correction-actions">
                <button
                  type="button"
                  className="merge-target-button"
                  onClick={handleConfirmMergeClick}
                  disabled={isCorrectionSubmitting}
                >
                  Sammensmelt her
                </button>
              </div>
            ) : (
              <div className="correction-actions">
                {hasCanonicalProduct && hasOtherTargetProducts ? (
                  <button
                    type="button"
                    className="correction-button"
                    onClick={handleStartMergeClick}
                    disabled={isCorrectionSubmitting}
                  >
                    Sammensmelt
                  </button>
                ) : null}
                {canOpenCorrectionEditor ? (
                  <button
                    type="button"
                    className="correction-button"
                    aria-expanded={isCorrectionOpen}
                    onClick={handleToggleCorrection}
                    disabled={isCorrectionSubmitting}
                  >
                    {isCorrectionOpen ? "Luk ret match" : "Ret match"}
                  </button>
                ) : null}
              </div>
            )}

            {isCorrectionOpen && !mergeSourceProduct ? (
              <OfferCorrectionControls
                group={group}
                categories={resolvedCategories}
                availableTargetProducts={targetProducts}
                isSubmitting={isCorrectionSubmitting}
                onReassignCategory={onReassignCategory!}
                onReassignOfferCategory={onReassignOfferCategory}
                onReassignOfferToProduct={onReassignOfferToProduct!}
                onClose={handleCloseCorrection}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
});
