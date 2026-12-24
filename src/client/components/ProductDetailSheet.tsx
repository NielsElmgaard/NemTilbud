import { useCallback, useMemo, useState } from "react";
import { isProductGroupKey } from "../../shared/offer-filtering.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import type {
  CategoryDto,
  OfferDto,
  OfferProductDto,
  ProductOfferGroupDto,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatMemberPriceUnparsedNote,
  formatMemberPricingDetail,
  formatShortDate,
  formatUnitPrice,
  formatValidityWindow,
  getChainBadgeStyle,
  getOfferEntryShoppingListQuantity,
  getOfferProductShoppingListQuantity,
} from "../format.js";
import { useProductHistoryQuery } from "../queries/use-offers-and-products-queries.js";
import {
  ItemTypeComparisonList,
  itemTypeComparisonCount,
  useItemTypeComparison,
} from "./ItemTypeComparisonList.js";
import { NextWeekWarningBadge } from "./NextWeekWarningBadge.js";
import { OfferAddButton } from "./OfferAddButton.js";
import {
  OfferCorrectionControls,
  type TargetProductOption,
} from "./OfferCorrectionControls.js";
import { OverflowMenu, type OverflowMenuItem } from "./OverflowMenu.js";
import { PriceHistoryChart } from "./PriceHistoryChart.js";
import { PriceVerdictBadge } from "./PriceVerdictBadge.js";
import {
  PrototypeVariantsStrip,
  useVariantsPrototype,
  VariantA,
  VariantB,
  VariantC,
  type DetailSheetSlots,
} from "./ProductDetailSheet.prototype.js";
import { SheetModal } from "./SheetModal.js";

const EMPTY_CATEGORIES: readonly CategoryDto[] = [];
const EMPTY_OFFERS: readonly OfferDto[] = [];
const EMPTY_TARGET_PRODUCTS: readonly TargetProductOption[] = [];
const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

export interface ProductDetailSheetProps {
  group: ProductOfferGroupDto;
  fetcher?: typeof fetch;
  shoppingListQuantitiesByOfferId?: ReadonlyMap<string, number>;
  /** Quantities keyed by `offerProductQuantityKey`. */
  shoppingListQuantitiesByOfferProduct?: ReadonlyMap<string, number>;
  /**
   * Alternative Offers that link to this group's Product among others,
   * listed under their full title so it is clear the price is shared.
   */
  sharedAlternativeOffers?: readonly OfferDto[];
  /**
   * The current Offers, from which the view compares the Offer with others
   * of the same Item Type (ADR-0011).
   */
  currentOffers?: readonly OfferDto[];
  addingOfferId?: string | null;
  /** Adds an Offer, for one of its Products when `productId` is given. */
  onAddOfferToShoppingList?: (
    offer: OfferDto,
    productId?: string,
  ) => void | Promise<void>;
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
 * Single-layer Product detail SheetModal displaying Tilbud details, lazy-loaded
 * Prishistorik tab for canonical Products, and an overflow menu for Ret match
 * (in-sheet sub-view) and Sammensmelt.
 */
function ProductHistoryPanel({
  productId,
  fetcher,
  id,
  labelledBy,
}: {
  productId: string;
  fetcher: typeof fetch;
  id?: string;
  /** The tab that controls the panel; without one it is not a tab panel. */
  labelledBy?: string;
}) {
  const role = labelledBy ? "tabpanel" : undefined;
  const historyQuery = useProductHistoryQuery(fetcher, productId, true);
  const history = historyQuery.data ?? null;
  const isLoading = historyQuery.isPending;
  const error =
    historyQuery.error instanceof Error
      ? historyQuery.error.message
      : historyQuery.error
        ? "Kunne ikke indlæse prishistorik."
        : null;

  const medianText = history?.summary
    ? (formatUnitPrice(
        history.summary.medianUnitPrice,
        history.summary.medianUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";
  const minText = history?.summary
    ? (formatUnitPrice(
        history.summary.minUnitPrice,
        history.summary.minUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";
  const maxText = history?.summary
    ? (formatUnitPrice(
        history.summary.maxUnitPrice,
        history.summary.maxUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";

  if (isLoading) {
    return (
      <div
        id={id}
        role={role}
        aria-labelledby={labelledBy}
        className="history-loading"
      >
        Henter prishistorik...
      </div>
    );
  }

  if (error) {
    return (
      <div
        id={id}
        role={role}
        aria-labelledby={labelledBy}
        className="detail-sheet-history"
      >
        <div role="alert" className="alert-banner">
          {error}
        </div>
      </div>
    );
  }

  if (!history) {
    return null;
  }

  return (
    <div
      id={id}
      role={role}
      aria-labelledby={labelledBy}
      className="detail-sheet-history"
    >
      {!history.summary.hasSufficientHistory ? (
        <div className="history-neutral-notice">
          Neutral prisvurdering: Kun {history.summary.dataPointCount}{" "}
          {history.summary.dataPointCount === 1 ? "måling" : "målinger"} de
          seneste 12 mdr. — kræver mindst {history.summary.minimumDataPoints}{" "}
          målinger for en fuld prisvurdering.
        </div>
      ) : null}

      <div className="history-stats-grid">
        <div className="history-stat-card">
          <span className="history-stat-label">12 mdr. median</span>
          <strong className="history-stat-value">{medianText}</strong>
        </div>
        <div className="history-stat-card is-low">
          <span className="history-stat-label">Laveste (12 mdr.)</span>
          <strong className="history-stat-value">{minText}</strong>
        </div>
        <div className="history-stat-card is-high">
          <span className="history-stat-label">Højeste (12 mdr.)</span>
          <strong className="history-stat-value">{maxText}</strong>
        </div>
      </div>

      <PriceHistoryChart points={history.points} summary={history.summary} />

      {history.points.length > 0 ? (
        <div className="history-points-section">
          <h3 className="history-points-heading">
            Historiske tilbud ({history.points.length})
          </h3>
          <ul className="history-points-list">
            {[...history.points].reverse().map((point) => (
              <li
                key={point.offerId}
                className={`history-point-row${!point.withinRolling12Months ? " is-outside-12m" : ""}`}
              >
                <span
                  className="chain-badge chain-badge-sm"
                  style={getChainBadgeStyle(point.chainColor)}
                >
                  {point.chainName}
                </span>
                <span className="history-point-date">
                  {formatShortDate(point.validFrom)}
                </span>
                <span className="history-point-pack">
                  {point.packSizeDisplay ?? ""}
                </span>
                <span className="history-point-total">
                  {formatDanishPrice(point.totalPrice)}
                </span>
                <strong className="history-point-unit">
                  {formatUnitPrice(
                    point.unitPriceMin,
                    point.unitPriceMax,
                    point.standardUnit,
                  )}
                </strong>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The Unit Price and pack size of one Product in an Offer (ADR-0012). */
function ProductUnitPriceDetails({
  offer,
  product,
}: {
  offer: OfferDto;
  product: OfferProductDto | undefined;
}) {
  const { unitPriceMin, unitPriceMax, packSizeDisplay } = productUnitPrice(
    offer,
    product,
  );
  const unitPrice = formatUnitPrice(
    unitPriceMin,
    unitPriceMax,
    offer.standardUnit,
  );
  return unitPrice || packSizeDisplay ? (
    <div className="alternative-details">
      {unitPrice ? (
        <span className="alternative-unit-price">{unitPrice}</span>
      ) : null}
      {packSizeDisplay ? (
        <span className="alternative-pack">{packSizeDisplay}</span>
      ) : null}
    </div>
  ) : null;
}

/**
 * One Product of an Alternative Offer (ADR-0010): its name, its Unit Price
 * and pack size, the Offer's Price
 * Verdict against this Product's history, its price history on demand, and a
 * Shopping List action that links the entry to this Product.
 */
function OfferProductSection({
  offer,
  product,
  fetcher,
  currentOffers,
  quantity,
  isAdding,
  onAdd,
}: {
  offer: OfferDto;
  product: OfferProductDto;
  fetcher: typeof fetch;
  currentOffers: readonly OfferDto[];
  quantity: number;
  isAdding: boolean;
  onAdd?: (offer: OfferDto, productId: string) => void | Promise<void>;
}) {
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isComparisonOpen, setIsComparisonOpen] = useState(false);
  const safeId = `${offer.id}-${product.id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const headingId = `offer-product-heading-${safeId}`;
  const historyId = `offer-product-history-${safeId}`;
  const comparisonId = `offer-product-comparison-${safeId}`;
  const itemTypeComparison = useItemTypeComparison(
    currentOffers,
    product,
    offer,
  );

  return (
    <section className="offer-product-section" aria-labelledby={headingId}>
      <div className="offer-product-top">
        <h4 id={headingId} className="offer-product-name">
          {product.name}
        </h4>
        {onAdd ? (
          <OfferAddButton
            itemName={product.name}
            quantity={quantity}
            disabled={isAdding}
            onClick={() => void onAdd(offer, product.id)}
          />
        ) : null}
      </div>
      <ProductUnitPriceDetails offer={offer} product={product} />
      {product.priceVerdict ? (
        <PriceVerdictBadge verdict={product.priceVerdict} compact />
      ) : null}
      <button
        type="button"
        className="offer-product-history-toggle"
        aria-expanded={isHistoryOpen}
        aria-controls={historyId}
        onClick={() => setIsHistoryOpen((open) => !open)}
      >
        {isHistoryOpen ? "Skjul prishistorik" : "Vis prishistorik"}
      </button>
      {isHistoryOpen ? (
        <ProductHistoryPanel
          id={historyId}
          productId={product.id}
          fetcher={fetcher}
        />
      ) : null}
      {itemTypeComparison ? (
        <>
          <button
            type="button"
            className="offer-product-comparison-toggle"
            aria-expanded={isComparisonOpen}
            aria-controls={comparisonId}
            onClick={() => setIsComparisonOpen((open) => !open)}
          >
            {isComparisonOpen
              ? `Skjul ${itemTypeComparison.itemTypeName.toLowerCase()}`
              : `Sammenlign ${itemTypeComparison.itemTypeName.toLowerCase()} (${itemTypeComparisonCount(itemTypeComparison.comparison)})`}
          </button>
          {isComparisonOpen ? (
            <div id={comparisonId} className="offer-product-comparison">
              <ItemTypeComparisonList
                itemTypeName={itemTypeComparison.itemTypeName}
                unit={offer.standardUnit}
                comparison={itemTypeComparison.comparison}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * The Alternative Offers a Product shares its price with, each under its full
 * Circular title (ADR-0010) and with the Product's own values in it.
 */
function SharedAlternativeOffersSection({
  productId,
  productName,
  offers,
  quantitiesByOfferProduct,
  addingOfferId,
  onAdd,
}: {
  productId: string;
  productName: string;
  offers: readonly OfferDto[];
  quantitiesByOfferProduct?: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  onAdd?: (offer: OfferDto, productId: string) => void | Promise<void>;
}) {
  const headingId = `shared-alternative-offers-${productId.replace(
    /[^a-zA-Z0-9_-]/g,
    "_",
  )}`;
  return (
    <section className="detail-sheet-alternatives" aria-labelledby={headingId}>
      <h3 id={headingId} className="detail-sheet-section-title">
        Også på tilbud som alternativ ({offers.length})
      </h3>
      <ul className="alternatives-list">
        {offers.map((offer) => {
          const quantity = getOfferProductShoppingListQuantity(
            offer,
            productId,
            quantitiesByOfferProduct,
          );
          return (
            <li key={offer.id} className="alternative-item">
              <div className="alternative-shared-offer">
                <p className="alternative-shared-title">{offer.title}</p>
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
                <ProductUnitPriceDetails
                  offer={offer}
                  product={offer.products.find((p) => p.id === productId)}
                />
                <div className="alternative-validity">
                  {formatValidityWindow(offer.validFrom, offer.validTo)}
                </div>
              </div>
              {onAdd ? (
                <div className="alternative-row-actions">
                  <OfferAddButton
                    itemName={`${productName} fra ${offer.title}`}
                    quantity={quantity}
                    disabled={addingOfferId === offer.id}
                    onClick={() => void onAdd(offer, productId)}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ProductDetailSheet({
  group,
  fetcher,
  shoppingListQuantitiesByOfferId,
  shoppingListQuantitiesByOfferProduct,
  sharedAlternativeOffers = EMPTY_OFFERS,
  currentOffers = EMPTY_OFFERS,
  addingOfferId = null,
  onAddOfferToShoppingList,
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
  const [activeTab, setActiveTab] = useState<"offers" | "history">("offers");
  const [focusedOfferId, setFocusedOfferId] = useState<string>(
    group.bestOffer.id,
  );
  const variantsPrototype = useVariantsPrototype();
  const safeIdSuffix = group.productId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const offersTabId = `detail-tab-offers-${safeIdSuffix}`;
  const historyTabId = `detail-tab-history-${safeIdSuffix}`;
  const offersPanelId = `detail-panel-offers-${safeIdSuffix}`;
  const historyPanelId = `detail-panel-history-${safeIdSuffix}`;

  const resolvedFetcher = fetcher ?? defaultFetch;
  const allOffers = useMemo(
    () => [group.bestOffer, ...group.alternativeOffers],
    [group.bestOffer, group.alternativeOffers],
  );
  const focusedOffer =
    allOffers.find((offer) => offer.id === focusedOfferId) ?? group.bestOffer;
  const isFocusedBestOffer = focusedOffer.id === group.bestOffer.id;
  const priceVerdict = isFocusedBestOffer
    ? (focusedOffer.priceVerdict ?? group.priceVerdict ?? null)
    : (focusedOffer.priceVerdict ?? null);
  const nextWeekWarning = isFocusedBestOffer
    ? (focusedOffer.nextWeekWarning ?? group.nextWeekWarning ?? null)
    : (focusedOffer.nextWeekWarning ?? null);
  const hasCanonicalProduct =
    isProductGroupKey(group.productId);
  const resolvedTab = hasCanonicalProduct ? activeTab : "offers";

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
  const canStartMerge = Boolean(onStartMerge) && hasCanonicalProduct;
  const hasOverflowActions = canOpenCorrectionEditor || canStartMerge;

  const formattedUnitPrice = formatUnitPrice(
    focusedOffer.unitPriceMin,
    focusedOffer.unitPriceMax,
    focusedOffer.standardUnit,
  );
  const memberPricingDetail = formatMemberPricingDetail(focusedOffer);
  const memberPriceUnparsedNote = formatMemberPriceUnparsedNote(focusedOffer);
  const showRawTitle =
    focusedOffer.title.trim().toLowerCase() !==
    group.productName.trim().toLowerCase();

  const focusedOfferQty = getOfferEntryShoppingListQuantity(
    focusedOffer,
    shoppingListQuantitiesByOfferId,
    shoppingListQuantitiesByOfferProduct,
  );
  const isAddingFocusedOffer = addingOfferId === focusedOffer.id;
  // An Alternative Offer gets one section per Product it links to (ADR-0010).
  const offerProducts =
    focusedOffer.products.length > 1 ? focusedOffer.products : [];
  // A single-Product Offer is compared under its Product's Item Type.
  const itemTypeComparison = useItemTypeComparison(
    currentOffers,
    focusedOffer.products.length === 1 ? focusedOffer.products[0] : undefined,
    focusedOffer,
  );
  const itemTypeHeadingId = `item-type-comparison-${safeIdSuffix}`;

  const handleOpenCorrection = useCallback(() => {
    onOpenCorrectionControls?.();
    setSubView("correction");
  }, [onOpenCorrectionControls]);

  const handleStartMerge = useCallback(() => {
    onStartMerge?.({
      productId: group.productId,
      productName: group.productName,
    });
  }, [group.productId, group.productName, onStartMerge]);

  const overflowItems: OverflowMenuItem[] = [];
  if (canOpenCorrectionEditor) {
    overflowItems.push({ label: "Ret match", onSelect: handleOpenCorrection });
  }
  if (canStartMerge) {
    overflowItems.push({ label: "Sammensmelt", onSelect: handleStartMerge });
  }

  const handleBackToDetails = useCallback(() => {
    setSubView("details");
  }, []);

  const subtitleContent = (
    <span className="detail-sheet-subtitle-row">
      <span className="category-pill">{group.categoryName}</span>
      {focusedOffer.isNonFood ? (
        <span className="nonfood-badge">Nonfood</span>
      ) : null}
      {focusedOffer.isUpcoming ? (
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
      <OverflowMenu
        ariaLabel="Flere handlinger"
        wrapperClassName="detail-sheet-menu-wrap"
        disabled={isCorrectionSubmitting}
        captureEscapeInsideDialog
        items={overflowItems}
      />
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
            initialOfferId={focusedOffer.id}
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
        <>
          {hasCanonicalProduct ? (
            <div
              className="sheet-tabs"
              role="tablist"
              aria-label="Produktvisninger"
            >
              <button
                id={offersTabId}
                type="button"
                role="tab"
                aria-selected={resolvedTab === "offers"}
                aria-controls={offersPanelId}
                className={`sheet-tab ${resolvedTab === "offers" ? "is-active" : ""}`}
                onClick={() => setActiveTab("offers")}
              >
                Tilbud
              </button>
              <button
                id={historyTabId}
                type="button"
                role="tab"
                aria-selected={resolvedTab === "history"}
                aria-controls={historyPanelId}
                className={`sheet-tab ${resolvedTab === "history" ? "is-active" : ""}`}
                onClick={() => setActiveTab("history")}
              >
                Prishistorik
              </button>
            </div>
          ) : null}

          {resolvedTab === "history" ? (
            <ProductHistoryPanel
              id={historyPanelId}
              labelledBy={historyTabId}
              productId={group.productId}
              fetcher={resolvedFetcher}
            />
          ) : (() => {
            const heroImageNode = focusedOffer.imageUrl ? (
              <div className="detail-sheet-image-wrap">
                <img
                  className="detail-sheet-image"
                  src={focusedOffer.imageUrl}
                  alt={focusedOffer.title}
                />
              </div>
            ) : null;

            const copyNode =
              showRawTitle || focusedOffer.description ? (
                <div className="detail-sheet-copy">
                  {showRawTitle ? (
                    <p className="detail-sheet-raw-title">
                      {focusedOffer.title}
                    </p>
                  ) : null}
                  {focusedOffer.description ? (
                    <p className="detail-sheet-description">
                      {focusedOffer.description}
                    </p>
                  ) : null}
                </div>
              ) : null;

            const bestOfferNode = (
              <section className="detail-sheet-best-offer">
                <div className="detail-sheet-offer-top">
                  <div className="detail-sheet-badges">
                    <span
                      className="chain-badge"
                      style={getChainBadgeStyle(focusedOffer.chainColor)}
                    >
                      {focusedOffer.chainName}
                    </span>
                    {focusedOffer.packSizeDisplay ? (
                      <span className="pack-size">
                        {focusedOffer.packSizeDisplay}
                      </span>
                    ) : null}
                    {focusedOffer.minBuyQuantity > 1 ? (
                      <span className="multibuy-badge">
                        Min. {focusedOffer.minBuyQuantity} stk.
                      </span>
                    ) : null}
                  </div>
                  <span className="offer-validity">
                    {formatValidityWindow(
                      focusedOffer.validFrom,
                      focusedOffer.validTo,
                    )}
                  </span>
                </div>

                <div className="detail-sheet-pricing">
                  <span className="detail-sheet-price">
                    {formatDanishPrice(focusedOffer.totalPrice)}
                  </span>
                  {formattedUnitPrice ? (
                    <span className="unit-price-pill">
                      {formattedUnitPrice}
                    </span>
                  ) : null}
                </div>
                {memberPricingDetail ? (
                  <p className="detail-sheet-member-pricing">
                    {memberPricingDetail}
                  </p>
                ) : null}
                {memberPriceUnparsedNote ? (
                  <p className="detail-sheet-member-note">
                    {memberPriceUnparsedNote}
                  </p>
                ) : null}

                {priceVerdict ? (
                  <PriceVerdictBadge verdict={priceVerdict} />
                ) : null}

                <div className="detail-sheet-primary-actions">
                  {onAddOfferToShoppingList ? (
                    <button
                      type="button"
                      className={`add-to-list-button${
                        focusedOfferQty > 0 ? " is-on-list" : ""
                      }`}
                      disabled={isAddingFocusedOffer}
                      onClick={() =>
                        void onAddOfferToShoppingList(focusedOffer)
                      }
                    >
                      {isAddingFocusedOffer
                        ? "Tilføjer..."
                        : focusedOfferQty > 0
                          ? `På indkøbslisten (${focusedOfferQty}) · +1`
                          : "Tilføj til indkøbsliste"}
                    </button>
                  ) : null}
                </div>
              </section>
            );

            const offerProductsNode =
              offerProducts.length > 0 ? (
                <section className="detail-sheet-offer-products">
                  <h3 className="detail-sheet-section-title">
                    Gælder for ({offerProducts.length})
                  </h3>
                  {offerProducts.map((product) => (
                    <OfferProductSection
                      key={`${focusedOffer.id}:${product.id}`}
                      offer={focusedOffer}
                      product={product}
                      fetcher={resolvedFetcher}
                      currentOffers={currentOffers}
                      quantity={getOfferProductShoppingListQuantity(
                        focusedOffer,
                        product.id,
                        shoppingListQuantitiesByOfferProduct,
                      )}
                      isAdding={isAddingFocusedOffer}
                      onAdd={onAddOfferToShoppingList}
                    />
                  ))}
                </section>
              ) : null;

            const nextWeekWarningNode = nextWeekWarning ? (
              <NextWeekWarningBadge warning={nextWeekWarning} defaultExpanded />
            ) : null;

            const allOffersNode =
              allOffers.length > 1 ? (
                <section className="detail-sheet-alternatives">
                  <h3 className="detail-sheet-section-title">
                    Alle tilbud ({allOffers.length})
                  </h3>
                  <ul className="alternatives-list">
                    {allOffers.map((offer) => {
                      const offerUnitPrice = formatUnitPrice(
                        offer.unitPriceMin,
                        offer.unitPriceMax,
                        offer.standardUnit,
                      );
                      const existingQty = getOfferEntryShoppingListQuantity(
                        offer,
                        shoppingListQuantitiesByOfferId,
                        shoppingListQuantitiesByOfferProduct,
                      );
                      const isAdding = addingOfferId === offer.id;
                      const isFocused = offer.id === focusedOffer.id;
                      const isCheapest = offer.id === group.bestOffer.id;
                      return (
                        <li
                          key={offer.id}
                          className={`alternative-item${isFocused ? " is-focused" : ""}`}
                        >
                          <button
                            type="button"
                            className="alternative-inspect-button"
                            aria-pressed={isFocused}
                            onClick={() => setFocusedOfferId(offer.id)}
                          >
                            <div className="alternative-top">
                              <div className="alternative-chain-group">
                                <span
                                  className="chain-badge chain-badge-sm"
                                  style={getChainBadgeStyle(offer.chainColor)}
                                >
                                  {offer.chainName}
                                </span>
                                {isCheapest ? (
                                  <span className="offer-best-badge">
                                    Billigst
                                  </span>
                                ) : null}
                              </div>
                              <span className="alternative-price">
                                {formatDanishPrice(offer.totalPrice)}
                              </span>
                            </div>
                            <div className="alternative-details">
                              {offerUnitPrice ? (
                                <span className="alternative-unit-price">
                                  {offerUnitPrice}
                                </span>
                              ) : null}
                              {offer.packSizeDisplay ? (
                                <span className="alternative-pack">
                                  {offer.packSizeDisplay}
                                </span>
                              ) : null}
                              {offer.minBuyQuantity > 1 ? (
                                <span className="multibuy-badge multibuy-badge-sm">
                                  Min. {offer.minBuyQuantity} stk.
                                </span>
                              ) : null}
                            </div>
                            <div className="alternative-validity">
                              {formatValidityWindow(
                                offer.validFrom,
                                offer.validTo,
                              )}
                            </div>
                          </button>
                          {onAddOfferToShoppingList ? (
                            <div className="alternative-row-actions">
                              <button
                                type="button"
                                className={`add-to-list-button add-to-list-button-sm${
                                  existingQty > 0 ? " is-on-list" : ""
                                }`}
                                disabled={isAdding}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void onAddOfferToShoppingList(offer);
                                }}
                              >
                                {isAdding
                                  ? "Tilføjer..."
                                  : existingQty > 0
                                    ? `På liste (${existingQty}) · +1`
                                    : "Tilføj"}
                              </button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null;

            const itemTypeComparisonNode = itemTypeComparison ? (
              <section
                className="detail-sheet-item-type-comparison"
                aria-labelledby={itemTypeHeadingId}
              >
                <h3
                  id={itemTypeHeadingId}
                  className="detail-sheet-section-title"
                >
                  {itemTypeComparison.itemTypeName} på tilbud (
                  {itemTypeComparisonCount(itemTypeComparison.comparison)})
                </h3>
                <ItemTypeComparisonList
                  itemTypeName={itemTypeComparison.itemTypeName}
                  unit={focusedOffer.standardUnit}
                  comparison={itemTypeComparison.comparison}
                />
              </section>
            ) : null;

            const sharedAlternativeOffersNode =
              hasCanonicalProduct && sharedAlternativeOffers.length > 0 ? (
                <SharedAlternativeOffersSection
                  productId={group.productId}
                  productName={group.productName}
                  offers={sharedAlternativeOffers}
                  quantitiesByOfferProduct={
                    shoppingListQuantitiesByOfferProduct
                  }
                  addingOfferId={addingOfferId}
                  onAdd={onAddOfferToShoppingList}
                />
              ) : null;

            const protoVariants = variantsPrototype?.variantsByOfferId.get(
              focusedOffer.id,
            );
            const variantsNode = protoVariants ? (
              <PrototypeVariantsStrip
                key={focusedOffer.id}
                variants={protoVariants}
                compactHeading={variantsPrototype?.variant === "B"}
              />
            ) : null;

            const slots: DetailSheetSlots = {
              heroImage: heroImageNode,
              copy: copyNode,
              bestOffer: bestOfferNode,
              variants: variantsNode,
              offerProducts: offerProductsNode,
              nextWeekWarning: nextWeekWarningNode,
              allOffers: allOffersNode,
              itemTypeComparison: itemTypeComparisonNode,
              sharedAlternativeOffers: sharedAlternativeOffersNode,
            };

            return (
              <div
                id={hasCanonicalProduct ? offersPanelId : undefined}
                role={hasCanonicalProduct ? "tabpanel" : undefined}
                aria-labelledby={hasCanonicalProduct ? offersTabId : undefined}
                className="detail-sheet-content"
              >
                {variantsPrototype?.variant === "B" ? (
                  <VariantB {...slots} />
                ) : variantsPrototype?.variant === "C" ? (
                  <VariantC {...slots} />
                ) : (
                  <VariantA {...slots} />
                )}
              </div>
            );
          })()}
        </>
      )}
    </SheetModal>
  );
}
