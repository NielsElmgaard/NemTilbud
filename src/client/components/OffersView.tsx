import {
  type MutableRefObject,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  defaultOfferSortForQuery,
  filterAndSortProductGroups,
  isProductGroupKey,
} from "../../shared/offer-filtering.js";
import type {
  CategoryDto,
  ChainDto,
  OfferDto,
  OfferSortMode,
  ProductOfferGroupDto,
  ProductSummaryDto,
} from "../../shared/types.js";
import { buildMergedProductOptions } from "../product-options.js";
import { useOffersQuery } from "../queries/use-offers-and-products-queries.js";
import { syncOfferUrlState } from "../url-state.js";
import { ChainFilterBar } from "./ChainFilterBar.js";
import {
  buildActiveFilterChips,
  FilterToolbar,
  type OfferSecondaryFilterControlsProps,
  WindowToggle,
  type ViewWindow,
  useIsDesktopFilters,
} from "./FilterToolbar.js";
import { OfferFilterSheet } from "./OfferFilterSheet.js";
import type { TargetProductOption } from "./OfferCorrectionControls.js";
import { ProductDetailSheet } from "./ProductDetailSheet.js";
import { useVariantsPrototype } from "./ProductDetailSheet.prototype.js";
import { ProductOfferCard } from "./ProductOfferCard.js";

const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

export interface OffersViewFilterState {
  window: ViewWindow;
  selectedCategoryId: string;
  searchQuery: string;
  sortMode: OfferSortMode;
  goodOffersOnly: boolean;
  restoreCategoryOnSearchClear?: boolean;
}

interface CategorySection {
  categoryId: string;
  categoryName: string;
  groups: ProductOfferGroupDto[];
}

interface OffersResultsProps {
  activeWindow: ViewWindow;
  activeChainIds: string[] | null;
  isLoading: boolean;
  groups: readonly ProductOfferGroupDto[];
  shoppingListQuantitiesByOfferId: ReadonlyMap<string, number>;
  shoppingListQuantitiesByOfferProduct: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  mergeSourceProduct: { productId: string; productName: string } | null;
  isCorrectionSubmitting: boolean;
  groupedByCategory: readonly CategorySection[] | null;
  onOpenDetail: (group: ProductOfferGroupDto) => void;
  onAddOfferToShoppingList: (
    offer: OfferDto,
    productId?: string,
  ) => void | Promise<void>;
  onConfirmMerge: (targetProductId: string) => Promise<void>;
  onCancelMerge: () => void;
}

const OffersResults = memo(function OffersResults({
  activeWindow,
  activeChainIds,
  isLoading,
  groups,
  groupedByCategory,
  shoppingListQuantitiesByOfferId,
  shoppingListQuantitiesByOfferProduct,
  addingOfferId,
  mergeSourceProduct,
  isCorrectionSubmitting,
  onOpenDetail,
  onAddOfferToShoppingList,
  onConfirmMerge,
  onCancelMerge,
}: OffersResultsProps) {
  const headingLabel =
    activeWindow === "upcoming"
      ? `Kommende tilbud (${groups.length})`
      : `Aktuelle tilbud (${groups.length})`;

  const renderOfferGrid = (sectionGroups: readonly ProductOfferGroupDto[]) => (
    <div className="offers-grid">
      {sectionGroups.map((group) => (
        <ProductOfferCard
          key={group.productId}
          group={group}
          onOpenDetail={onOpenDetail}
          onAddOfferToShoppingList={onAddOfferToShoppingList}
          shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
          shoppingListQuantitiesByOfferProduct={
            shoppingListQuantitiesByOfferProduct
          }
          addingOfferId={addingOfferId}
          mergeSourceProduct={mergeSourceProduct}
          isCorrectionSubmitting={isCorrectionSubmitting}
          onConfirmMerge={onConfirmMerge}
        />
      ))}
    </div>
  );

  return (
    <>
      <div className="toolbar">
        <h2 className="section-heading">{headingLabel}</h2>
      </div>

      {mergeSourceProduct ? (
        <div className="merge-banner" role="status">
          <span>
            Sammensmelt{" "}
            <strong>&quot;{mergeSourceProduct.productName}&quot;</strong> med…
          </span>
          <button
            type="button"
            className="secondary-button"
            onClick={onCancelMerge}
            disabled={isCorrectionSubmitting}
          >
            Annuller
          </button>
        </div>
      ) : null}

      {isLoading && groups.length === 0 ? (
        <div className="empty-state">Henter tilbud...</div>
      ) : groups.length === 0 ? (
        <div className="empty-state">
          {activeChainIds !== null && activeChainIds.length === 0
            ? "Ingen kæder valgt. Vælg en eller flere kæder under Filtre for at se tilbud."
            : activeWindow === "upcoming"
              ? "Ingen kommende tilbud fundet for dine valgte filtre."
              : 'Ingen aktuelle tilbud fundet. Prøv at justere dine filtre, eller åbn Indstillinger → Kædestatus og vælg "Opdater tilbud nu".'}
        </div>
      ) : groupedByCategory && groupedByCategory.length > 1 ? (
        <div className="category-sections">
          {groupedByCategory.map((section) => (
            <section key={section.categoryId} className="category-section">
              <h3 className="category-section-heading">
                {section.categoryName}{" "}
                <span className="category-count">({section.groups.length})</span>
              </h3>
              {renderOfferGrid(section.groups)}
            </section>
          ))}
        </div>
      ) : (
        renderOfferGrid(groups)
      )}
    </>
  );
});

export interface OffersViewProps {
  fetcher: typeof fetch;
  isBootstrapped: boolean;
  isBootstrapping: boolean;
  chains: readonly ChainDto[];
  categories: readonly CategoryDto[];
  defaultChainIds: readonly string[];
  activeChainIds: string[] | null;
  defaultIncludeNonFood?: boolean;
  includeNonFood: boolean;
  allProducts: readonly ProductSummaryDto[];
  shoppingListQuantitiesByOfferId: ReadonlyMap<string, number>;
  shoppingListQuantitiesByOfferProduct: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  isCorrectionSubmitting: boolean;
  hasGlobalError: boolean;
  persistedStateRef?: MutableRefObject<OffersViewFilterState>;
  onToggleChain: (chainId: string) => void;
  onResetChains: () => void;
  onIncludeNonFoodChange: (include: boolean) => void;
  onAddOfferToShoppingList: (
    offer: OfferDto,
    productId?: string,
  ) => void | Promise<void>;
  onConfirmMerge: (
    sourceProductId: string,
    targetProductId: string,
  ) => Promise<boolean>;
  onReassignCategory: (
    productId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferCategory: (
    offerId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferToProduct: (
    offerId: string,
    targetProductId: string,
  ) => Promise<void>;
  onOpenCorrectionControls: () => void;
}

/** Isolated Offers browsing view holding search, filter, window, and Offer list rendering state. */
export const OffersView = memo(function OffersView({
  fetcher,
  isBootstrapped,
  isBootstrapping,
  chains,
  categories,
  defaultChainIds,
  activeChainIds,
  defaultIncludeNonFood = false,
  includeNonFood,
  allProducts,
  shoppingListQuantitiesByOfferId,
  shoppingListQuantitiesByOfferProduct,
  addingOfferId,
  isCorrectionSubmitting,
  hasGlobalError,
  persistedStateRef,
  onToggleChain,
  onResetChains,
  onIncludeNonFoodChange,
  onAddOfferToShoppingList,
  onConfirmMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
}: OffersViewProps) {
  const [activeWindow, setActiveWindow] = useState<ViewWindow>(
    () => persistedStateRef?.current.window ?? "current",
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    () => persistedStateRef?.current.selectedCategoryId ?? "",
  );
  const [searchQuery, setSearchQuery] = useState<string>(
    () => persistedStateRef?.current.searchQuery ?? "",
  );
  const [sortMode, setSortMode] = useState<OfferSortMode>(
    () => persistedStateRef?.current.sortMode ?? "category",
  );
  const [restoreCategoryOnSearchClear, setRestoreCategoryOnSearchClear] =
    useState<boolean>(
      () =>
        persistedStateRef?.current.restoreCategoryOnSearchClear ??
        (searchQuery.trim().length > 0 && sortMode === "relevance"),
    );
  const [goodOffersOnly, setGoodOffersOnly] = useState<boolean>(
    () => persistedStateRef?.current.goodOffersOnly ?? false,
  );
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState<boolean>(false);
  const isDesktopFilters = useIsDesktopFilters();
  const [mergeSourceProduct, setMergeSourceProduct] = useState<{
    productId: string;
    productName: string;
  } | null>(null);
  const variantsPrototype = useVariantsPrototype();
  const [detailProductId, setDetailProductId] = useState<string | null>(
    () => variantsPrototype?.initialOpenProductId ?? null,
  );

  useEffect(() => {
    if (isDesktopFilters && isFilterSheetOpen) {
      setIsFilterSheetOpen(false);
    }
  }, [isDesktopFilters, isFilterSheetOpen]);

  useEffect(() => {
    if (persistedStateRef) {
      persistedStateRef.current = {
        window: activeWindow,
        selectedCategoryId,
        searchQuery,
        sortMode,
        goodOffersOnly,
        restoreCategoryOnSearchClear,
      };
    }
    syncOfferUrlState({
      tab: "offers",
      window: activeWindow,
      q: searchQuery,
      categoryId: selectedCategoryId,
      goodOffersOnly,
      sort: sortMode,
    });
  }, [
    persistedStateRef,
    activeWindow,
    selectedCategoryId,
    searchQuery,
    sortMode,
    goodOffersOnly,
    restoreCategoryOnSearchClear,
  ]);

  const mergeSourceProductRef = useRef(mergeSourceProduct);
  mergeSourceProductRef.current = mergeSourceProduct;

  const offersQuery = useOffersQuery(
    fetcher,
    {
      window: activeWindow,
      chainIds: activeChainIds,
      includeNonFood,
    },
    isBootstrapped,
  );

  const rawGroups = offersQuery.data ?? EMPTY_GROUPS;

  // The detail view compares an Offer with other current Offers of its Item
  // Type (ADR-0011), so another window loads the current Offers for it.
  const currentOffersQuery = useOffersQuery(
    fetcher,
    {
      window: "current",
      chainIds: activeChainIds,
      includeNonFood,
    },
    isBootstrapped && activeWindow !== "current" && detailProductId !== null,
  );
  const currentGroups =
    activeWindow === "current"
      ? rawGroups
      : (currentOffersQuery.data ?? EMPTY_GROUPS);
  const currentOffers = useMemo(
    () => currentGroups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]),
    [currentGroups],
  );

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredCategoryId = useDeferredValue(selectedCategoryId);
  const deferredGoodOffersOnly = useDeferredValue(goodOffersOnly);
  const deferredSortMode = useDeferredValue(sortMode);

  const groups = useMemo(
    () =>
      filterAndSortProductGroups(rawGroups, {
        q: deferredSearchQuery,
        categoryId: deferredCategoryId,
        goodOffersOnly: deferredGoodOffersOnly,
        sort: deferredSortMode,
      }),
    [
      rawGroups,
      deferredSearchQuery,
      deferredCategoryId,
      deferredGoodOffersOnly,
      deferredSortMode,
    ],
  );

  const groupedByCategory = useMemo(() => {
    if (deferredSortMode !== "category" || deferredCategoryId) {
      return null;
    }
    const sections: CategorySection[] = [];
    const byId = new Map<string, CategorySection>();
    for (const group of groups) {
      const existing = byId.get(group.categoryId);
      if (existing) {
        existing.groups.push(group);
      } else {
        const section: CategorySection = {
          categoryId: group.categoryId,
          categoryName: group.categoryName,
          groups: [group],
        };
        byId.set(group.categoryId, section);
        sections.push(section);
      }
    }
    return sections;
  }, [groups, deferredSortMode, deferredCategoryId]);

  const availableTargetProducts: TargetProductOption[] = useMemo(
    () => buildMergedProductOptions(allProducts, rawGroups),
    [allProducts, rawGroups],
  );

  const resolvedActiveChainIds = useMemo(
    () => activeChainIds ?? chains.map((c) => c.id),
    [activeChainIds, chains],
  );

  const handleOpenDetail = useCallback((group: ProductOfferGroupDto) => {
    setDetailProductId(group.productId);
  }, []);

  const handleCloseDetail = useCallback(() => {
    setDetailProductId(null);
  }, []);

  const defaultSortMode = defaultOfferSortForQuery(searchQuery);
  const hasSearchQuery = defaultSortMode === "relevance";

  const handleSearchQueryChange = useCallback(
    (nextQuery: string) => {
      const wasActive = searchQuery.trim().length > 0;
      const isActive = nextQuery.trim().length > 0;
      setSearchQuery(nextQuery);
      if (!wasActive && isActive) {
        if (sortMode === "category") {
          setRestoreCategoryOnSearchClear(true);
          setSortMode("relevance");
        } else {
          setRestoreCategoryOnSearchClear(false);
        }
      } else if (wasActive && !isActive) {
        if (restoreCategoryOnSearchClear || sortMode === "relevance") {
          setSortMode("category");
        }
        setRestoreCategoryOnSearchClear(false);
      }
    },
    [searchQuery, sortMode, restoreCategoryOnSearchClear],
  );

  const secondaryFilters: OfferSecondaryFilterControlsProps = useMemo(
    () => ({
      categories,
      selectedCategoryId,
      onCategoryChange: setSelectedCategoryId,
      sortMode,
      onSortChange: setSortMode,
      hasSearchQuery,
      goodOffersOnly,
      onGoodOffersOnlyChange: setGoodOffersOnly,
      includeNonFood,
      onIncludeNonFoodChange,
    }),
    [
      categories,
      selectedCategoryId,
      sortMode,
      hasSearchQuery,
      goodOffersOnly,
      includeNonFood,
      onIncludeNonFoodChange,
    ],
  );

  const activeFilterChips = useMemo(
    () =>
      buildActiveFilterChips({
        ...secondaryFilters,
        defaultSortMode,
        chains,
        activeChainIds: resolvedActiveChainIds,
        defaultChainIds,
        onResetChains,
        defaultIncludeNonFood,
      }),
    [
      secondaryFilters,
      defaultSortMode,
      chains,
      resolvedActiveChainIds,
      defaultChainIds,
      onResetChains,
      defaultIncludeNonFood,
    ],
  );

  const activeFilterCount = activeFilterChips.length;

  const handleResetAllFilters = useCallback(() => {
    setSelectedCategoryId("");
    setGoodOffersOnly(false);
    setSortMode(defaultSortMode);
    onResetChains();
    onIncludeNonFoodChange(defaultIncludeNonFood);
  }, [defaultSortMode, onResetChains, onIncludeNonFoodChange, defaultIncludeNonFood]);

  const handleStartMerge = useCallback(
    (source: { productId: string; productName: string }) => {
      setDetailProductId(null);
      setMergeSourceProduct(source);
    },
    [],
  );

  const handleCancelMerge = useCallback(() => {
    setMergeSourceProduct(null);
  }, []);

  const handleConfirmMerge = useCallback(
    async (targetProductId: string) => {
      const source = mergeSourceProductRef.current;
      if (!source) {
        return;
      }
      const merged = await onConfirmMerge(source.productId, targetProductId);
      if (merged) {
        setMergeSourceProduct(null);
      }
    },
    [onConfirmMerge],
  );

  const activeDetailGroup = useMemo(
    () =>
      detailProductId
        ? (groups.find((g) => g.productId === detailProductId) ??
          rawGroups.find((g) => g.productId === detailProductId) ??
          null)
        : null,
    [detailProductId, groups, rawGroups],
  );

  // The Alternative Offers that link to the open Product among others, so its
  // view shows where its price is shared (ADR-0010).
  const sharedAlternativeOffers = useMemo(
    () =>
      activeDetailGroup && isProductGroupKey(activeDetailGroup.productId)
        ? rawGroups
            // Every Offer in the list; a group's alternativeOffers are its
            // other Chains' Offers, not Alternative Offers.
            .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
            .filter(
              (offer) =>
                offer.products.length > 1 &&
                offer.products.some(
                  (p) => p.id === activeDetailGroup.productId,
                ),
            )
        : [],
    [activeDetailGroup, rawGroups],
  );

  const isLoading = isBootstrapping || offersQuery.isPending;
  const offersError =
    !hasGlobalError && offersQuery.error
      ? offersQuery.error instanceof Error
        ? offersQuery.error.message
        : "Kunne ikke hente tilbud."
      : null;

  return (
    <>
      {offersError ? (
        <div role="alert" className="alert-banner">
          {offersError}
        </div>
      ) : null}

      {isDesktopFilters ? (
        <>
          <ChainFilterBar
            chains={chains}
            activeChainIds={resolvedActiveChainIds}
            defaultChainIds={defaultChainIds}
            onToggleChain={onToggleChain}
            onResetToDefaults={onResetChains}
          />

          <FilterToolbar
            window={activeWindow}
            onWindowChange={setActiveWindow}
            searchQuery={searchQuery}
            onSearchQueryChange={handleSearchQueryChange}
            secondaryFilters={secondaryFilters}
          />
        </>
      ) : (
        <div className="mobile-filters-bar">
          <div className="mobile-filter-row">
            <div className="search-wrap">
              <input
                type="search"
                className="search-input"
                aria-label="Søg i tilbud"
                placeholder="Søg produkt, mærke, kategori..."
                value={searchQuery}
                onChange={(event) =>
                  handleSearchQueryChange(event.target.value)
                }
              />
            </div>
            <button
              type="button"
              className="filter-trigger-button"
              aria-label={
                activeFilterCount > 0
                  ? `Filtre (${activeFilterCount})`
                  : "Filtre"
              }
              aria-haspopup="dialog"
              aria-expanded={isFilterSheetOpen}
              onClick={() => setIsFilterSheetOpen(true)}
            >
              <span>Filtre</span>
              {activeFilterCount > 0 ? (
                <span className="filter-count-badge" aria-hidden="true">
                  {activeFilterCount}
                </span>
              ) : null}
            </button>
          </div>
          <div className="mobile-window-row">
            <WindowToggle
              window={activeWindow}
              onWindowChange={setActiveWindow}
            />
          </div>
          {activeFilterChips.length > 0 ? (
            <div
              className="active-filter-chips"
              role="list"
              aria-label="Aktive filtre"
            >
              {activeFilterChips.map((chip) => (
                <div
                  key={chip.id}
                  role="listitem"
                  className="active-filter-chip-item"
                >
                  <button
                    type="button"
                    className="active-filter-chip"
                    aria-label={`Fjern filter: ${chip.label}`}
                    onClick={chip.onRemove}
                  >
                    <span>{chip.label}</span>
                    <span
                      className="active-filter-chip-remove"
                      aria-hidden="true"
                    >
                      ×
                    </span>
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {!isDesktopFilters && isFilterSheetOpen ? (
        <OfferFilterSheet
          chains={chains}
          activeChainIds={resolvedActiveChainIds}
          defaultChainIds={defaultChainIds}
          onToggleChain={onToggleChain}
          onResetChains={onResetChains}
          secondaryFilters={secondaryFilters}
          hasActiveNonDefaultFilters={activeFilterCount > 0}
          onResetAllFilters={handleResetAllFilters}
          liveResultCount={groups.length}
          onClose={() => setIsFilterSheetOpen(false)}
        />
      ) : null}

      <OffersResults
        activeWindow={activeWindow}
        activeChainIds={activeChainIds}
        isLoading={isLoading}
        groups={groups}
        groupedByCategory={groupedByCategory}
        shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
        shoppingListQuantitiesByOfferProduct={
          shoppingListQuantitiesByOfferProduct
        }
        addingOfferId={addingOfferId}
        mergeSourceProduct={mergeSourceProduct}
        isCorrectionSubmitting={isCorrectionSubmitting}
        onOpenDetail={handleOpenDetail}
        onAddOfferToShoppingList={onAddOfferToShoppingList}
        onConfirmMerge={handleConfirmMerge}
        onCancelMerge={handleCancelMerge}
      />

      {activeDetailGroup ? (
        <ProductDetailSheet
          key={activeDetailGroup.productId}
          group={activeDetailGroup}
          fetcher={fetcher}
          shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
          shoppingListQuantitiesByOfferProduct={
            shoppingListQuantitiesByOfferProduct
          }
          sharedAlternativeOffers={sharedAlternativeOffers}
          currentOffers={currentOffers}
          addingOfferId={addingOfferId}
          onAddOfferToShoppingList={onAddOfferToShoppingList}
          categories={categories}
          availableTargetProducts={availableTargetProducts}
          isCorrectionSubmitting={isCorrectionSubmitting}
          onStartMerge={handleStartMerge}
          onReassignCategory={onReassignCategory}
          onReassignOfferCategory={onReassignOfferCategory}
          onReassignOfferToProduct={onReassignOfferToProduct}
          onOpenCorrectionControls={onOpenCorrectionControls}
          onClose={handleCloseDetail}
        />
      ) : null}
    </>
  );
});
