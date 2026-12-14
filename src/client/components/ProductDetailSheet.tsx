import { useCallback, useEffect, useRef, useState } from "react";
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
import { SheetModal } from "./SheetModal.js";

const EMPTY_CATEGORIES: readonly CategoryDto[] = [];
const EMPTY_TARGET_PRODUCTS: readonly TargetProductOption[] = [];

export interface ProductDetailSheetProps {
  group: ProductOfferGroupDto;
  shoppingListQuantitiesByOfferId?: ReadonlyMap<string, number>;
  addingOfferId?: string | null;
  onAddOfferToShoppingList?: (offer: OfferDto) => void | Promise<void>;
  onOpenHistory?: (productId: string, productName: string) => void;
  categories?: readonly CategoryDto[];
  availableTargetProducts?: readonly TargetProductOption[];
  isCorrectionSubmitting?: boolean;
  onStartMerge?: (source: { productId: string; productName: string }) => void;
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
  onClose: () => void;
}

/**
 * Single-layer Product detail SheetModal displaying full Price Verdict,
 * expanded Next-Week Warning, raw Circular title, description, validity window,
 * alternative Offers, Prishistorik trigger, and an overflow menu for Ret match
 * (in-sheet sub-view) and Sammensmelt.
 */
export function ProductDetailSheet({
  group,
  shoppingListQuantitiesByOfferId,
  addingOfferId = null,
  onAddOfferToShoppingList,
  onOpenHistory,
  categories,
  availableTargetProducts,
  isCorrectionSubmitting = false,
  onStartMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
  onClose,
}: ProductDetailSheetProps) {
  const [subView, setSubView] = useState<"details" | "correction">("details");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  const { bestOffer, alternativeOffers } = group;
  const priceVerdict = group.priceVerdict ?? bestOffer.priceVerdict ?? null;
  const nextWeekWarning =
    group.nextWeekWarning ?? bestOffer.nextWeekWarning ?? null;
  const hasCanonicalProduct =
    Boolean(group.productId) && !group.productId.startsWith("offer:");
  const canOpenHistory = Boolean(onOpenHistory) && hasCanonicalProduct;

  const resolvedCategories = categories ?? EMPTY_CATEGORIES;
  const targetProducts = availableTargetProducts ?? EMPTY_TARGET_PRODUCTS;
  const hasOtherTargetProducts = targetProducts.some(
    (p) => p.productId !== group.productId,
  );
  const canOpenCorrectionEditor =
    Boolean(onReassignCategory && onReassignOfferToProduct) &&
    ((resolvedCategories.length > 0 &&
      (hasCanonicalProduct || Boolean(onReassignOfferCategory))) ||
      hasOtherTargetProducts);
  const canStartMerge =
    Boolean(onStartMerge) && hasCanonicalProduct && hasOtherTargetProducts;
  const hasOverflowActions = canOpenCorrectionEditor || canStartMerge;

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuWrapRef.current &&
        !menuWrapRef.current.contains(event.target as Node)
      ) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [isMenuOpen]);

  const formattedUnitPrice = formatUnitPrice(
    bestOffer.unitPriceMin,
    bestOffer.unitPriceMax,
    bestOffer.standardUnit,
  );
  const showRawTitle =
    bestOffer.title.trim().toLowerCase() !==
    group.productName.trim().toLowerCase();

  const bestOfferQty = shoppingListQuantitiesByOfferId?.get(bestOffer.id) ?? 0;
  const isAddingBestOffer = addingOfferId === bestOffer.id;

  // Keeps single-layer dialog behavior by closing this sheet before opening ProductHistoryModal (#37 folds it into a tab).
  const handleOpenHistory = useCallback(() => {
    onClose();
    onOpenHistory?.(group.productId, group.productName);
  }, [group.productId, group.productName, onClose, onOpenHistory]);

  const handleOpenCorrection = useCallback(() => {
    setIsMenuOpen(false);
    onOpenCorrectionControls?.();
    setSubView("correction");
  }, [onOpenCorrectionControls]);

  const handleStartMerge = useCallback(() => {
    setIsMenuOpen(false);
    onStartMerge?.({
      productId: group.productId,
      productName: group.productName,
    });
  }, [group.productId, group.productName, onStartMerge]);

  const handleBackToDetails = useCallback(() => {
    setSubView("details");
  }, []);

  const subtitleContent = (
    <span className="detail-sheet-subtitle-row">
      <span className="category-pill">{group.categoryName}</span>
      {bestOffer.isNonFood ? (
        <span className="nonfood-badge">Nonfood</span>
      ) : null}
      {bestOffer.isUpcoming ? (
        <span className="upcoming-badge">Kommende</span>
      ) : null}
    </span>
  );

  const headerActions =
    subView === "correction" ? (
      <button
        type="button"
        className="sheet-back-button"
        onClick={handleBackToDetails}
        disabled={isCorrectionSubmitting}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
        <span>Tilbage</span>
      </button>
    ) : hasOverflowActions ? (
      <div className="detail-sheet-menu-wrap" ref={menuWrapRef}>
        <button
          type="button"
          className="sheet-overflow-button"
          aria-label="Flere handlinger"
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          disabled={isCorrectionSubmitting}
          onClick={() => setIsMenuOpen((prev) => !prev)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="5" cy="12" r="1.75" />
            <circle cx="12" cy="12" r="1.75" />
            <circle cx="19" cy="12" r="1.75" />
          </svg>
        </button>
        {isMenuOpen ? (
          <div className="sheet-overflow-menu" role="menu">
            {canOpenCorrectionEditor ? (
              <button
                type="button"
                role="menuitem"
                className="sheet-overflow-item"
                onClick={handleOpenCorrection}
              >
                Ret match
              </button>
            ) : null}
            {canStartMerge ? (
              <button
                type="button"
                role="menuitem"
                className="sheet-overflow-item"
                onClick={handleStartMerge}
              >
                Sammensmelt
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <SheetModal
      title={group.productName}
      subtitle={subtitleContent}
      headerActions={headerActions}
      onClose={onClose}
      className="product-detail-sheet"
    >
      {subView === "correction" ? (
        <div className="detail-sheet-correction-view">
          <OfferCorrectionControls
            group={group}
            categories={resolvedCategories}
            availableTargetProducts={targetProducts}
            isSubmitting={isCorrectionSubmitting}
            onReassignCategory={onReassignCategory!}
            onReassignOfferCategory={onReassignOfferCategory}
            onReassignOfferToProduct={onReassignOfferToProduct!}
            onClose={handleBackToDetails}
          />
        </div>
      ) : (
        <div className="detail-sheet-content">
          {bestOffer.imageUrl ? (
            <div className="detail-sheet-image-wrap">
              <img
                className="detail-sheet-image"
                src={bestOffer.imageUrl}
                alt={bestOffer.title}
              />
            </div>
          ) : null}

          {showRawTitle || bestOffer.description ? (
            <div className="detail-sheet-copy">
              {showRawTitle ? (
                <p className="detail-sheet-raw-title">{bestOffer.title}</p>
              ) : null}
              {bestOffer.description ? (
                <p className="detail-sheet-description">
                  {bestOffer.description}
                </p>
              ) : null}
            </div>
          ) : null}

          <section className="detail-sheet-best-offer">
            <div className="detail-sheet-offer-top">
              <div className="detail-sheet-badges">
                <span
                  className="chain-badge"
                  style={getChainBadgeStyle(bestOffer.chainColor)}
                >
                  {bestOffer.chainName}
                </span>
                {bestOffer.packSizeDisplay ? (
                  <span className="pack-size">{bestOffer.packSizeDisplay}</span>
                ) : null}
                {bestOffer.minBuyQuantity > 1 ? (
                  <span className="multibuy-badge">
                    Min. {bestOffer.minBuyQuantity} stk.
                  </span>
                ) : null}
              </div>
              <span className="offer-validity">
                {formatValidityWindow(bestOffer.validFrom, bestOffer.validTo)}
              </span>
            </div>

            <div className="detail-sheet-pricing">
              <span className="detail-sheet-price">
                {formatDanishPrice(bestOffer.totalPrice)}
              </span>
              {formattedUnitPrice ? (
                <span className="unit-price-pill">{formattedUnitPrice}</span>
              ) : null}
            </div>

            {priceVerdict ? <PriceVerdictBadge verdict={priceVerdict} /> : null}

            <div className="detail-sheet-primary-actions">
              {onAddOfferToShoppingList ? (
                <button
                  type="button"
                  className={`add-to-list-button${
                    bestOfferQty > 0 ? " is-on-list" : ""
                  }`}
                  disabled={isAddingBestOffer}
                  onClick={() => void onAddOfferToShoppingList(bestOffer)}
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
                  onClick={handleOpenHistory}
                >
                  Prishistorik
                </button>
              ) : null}
            </div>
          </section>

          {nextWeekWarning ? (
            <NextWeekWarningBadge warning={nextWeekWarning} defaultExpanded />
          ) : null}

          {alternativeOffers.length > 0 ? (
            <section className="detail-sheet-alternatives">
              <h3 className="detail-sheet-section-title">
                Andre tilbud ({alternativeOffers.length})
              </h3>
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
                            className={`add-to-list-button add-to-list-button-sm${
                              altExistingQty > 0 ? " is-on-list" : ""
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
            </section>
          ) : null}
        </div>
      )}
    </SheetModal>
  );
}
