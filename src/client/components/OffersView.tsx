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
import { filterAndSortProductGroups } from "../../shared/offer-filtering.js";
import type {
  CategoryDto,
  ChainDto,
  OfferDto,
  OfferSortMode,
  ProductOfferGroupDto,
  ProductSummaryDto,
} from "../../shared/types.js";
import { useOffersQuery } from "../queries/use-offers-and-products-queries.js";
import { syncOfferUrlState } from "../url-state.js";
import { ChainFilterBar } from "./ChainFilterBar.js";
import { FilterToolbar, type ViewWindow } from "./FilterToolbar.js";
import type { TargetProductOption } from "./OfferCorrectionControls.js";
import { ProductOfferCard } from "./ProductOfferCard.js";

const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

export interface OffersViewFilterState {
  window: ViewWindow;
  selectedCategoryId: string;
  searchQuery: string;
  sortMode: OfferSortMode;
  goodOffersOnly: boolean;
}

interface CategorySection {
  categoryId: string;
  categoryName: string;
  items: ProductOfferGroupDto[];
}

interface OffersGridProps {
  items: readonly ProductOfferGroupDto[];
  categories: readonly CategoryDto[];
  availableTargetProducts: readonly TargetProductOption[];
  shoppingListQuantitiesByOfferId: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  mergeSourceProduct: { productId: string; productName: string } | null;
  isCorrectionSubmitting: boolean;
  onAddOfferToShoppingList: (offer: OfferDto) => void | Promise<void>;
  onOpenHistory: (productId: string, productName: string) => void;
  onStartMerge: (source: { productId: string; productName: string }) => void;
  onConfirmMerge: (targetProductId: string) => Promise<void>;
  onCancelMerge: () => void;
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

const OffersGrid = memo(function OffersGrid({
  items,
  categories,
  availableTargetProducts,
  shoppingListQuantitiesByOfferId,
  addingOfferId,
  mergeSourceProduct,
  isCorrectionSubmitting,
  onAddOfferToShoppingList,
  onOpenHistory,
  onStartMerge,
  onConfirmMerge,
  onCancelMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
}: OffersGridProps) {
  return (
    <div className="offers-grid">
      {items.map((group) => (
        <ProductOfferCard
          key={group.productId}
          group={group}
          onAddOfferToShoppingList={onAddOfferToShoppingList}
          shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
          addingOfferId={addingOfferId}
          onOpenHistory={onOpenHistory}
          categories={categories}
          availableTargetProducts={availableTargetProducts}
          mergeSourceProduct={mergeSourceProduct}
          isCorrectionSubmitting={isCorrectionSubmitting}
          onStartMerge={onStartMerge}
          onConfirmMerge={onConfirmMerge}
          onCancelMerge={onCancelMerge}
          onReassignCategory={onReassignCategory}
          onReassignOfferCategory={onReassignOfferCategory}
          onReassignOfferToProduct={onReassignOfferToProduct}
          onOpenCorrectionControls={onOpenCorrectionControls}
        />
      ))}
    </div>
  );
});

interface OffersResultsProps {
  activeWindow: ViewWindow;
  activeChainIds: string[] | null;
  isLoading: boolean;
  groups: readonly ProductOfferGroupDto[];
  groupedByCategory: readonly CategorySection[] | null;
  categories: readonly CategoryDto[];
  availableTargetProducts: readonly TargetProductOption[];
  shoppingListQuantitiesByOfferId: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  mergeSourceProduct: { productId: string; productName: string } | null;
  isCorrectionSubmitting: boolean;
  onAddOfferToShoppingList: (offer: OfferDto) => void | Promise<void>;
  onOpenHistory: (productId: string, productName: string) => void;
  onStartMerge: (source: { productId: string; productName: string }) => void;
  onConfirmMerge: (targetProductId: string) => Promise<void>;
  onCancelMerge: () => void;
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

const OffersResults = memo(function OffersResults({
  activeWindow,
  activeChainIds,
  isLoading,
  groups,
  groupedByCategory,
  categories,
  availableTargetProducts,
  shoppingListQuantitiesByOfferId,
  addingOfferId,
  mergeSourceProduct,
  isCorrectionSubmitting,
  onAddOfferToShoppingList,
  onOpenHistory,
  onStartMerge,
  onConfirmMerge,
  onCancelMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
}: OffersResultsProps) {
  const headingLabel =
    activeWindow === "upcoming"
      ? `Kommende tilbud (${groups.length})`
      : `Aktuelle tilbud (${groups.length})`;

  return (
    <>
      <div className="toolbar">
        <h2 className="section-heading">{headingLabel}</h2>
      </div>

      {mergeSourceProduct ? (
        <div className="merge-banner" role="status">
          <span>
            Vælg et produkt at sammensmelte{" "}
            <strong>&quot;{mergeSourceProduct.productName}&quot;</strong> med.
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
            ? "Ingen kæder valgt. Slå en eller flere kæder til ovenfor for at se tilbud."
            : activeWindow === "upcoming"
              ? "Ingen kommende tilbud fundet for dine valgte filtre."
              : 'Ingen aktuelle tilbud fundet. Prøv at justere dine filtre eller klik på "Opdater tilbud".'}
        </div>
      ) : groupedByCategory && groupedByCategory.length > 1 ? (
        <div className="category-sections">
          {groupedByCategory.map((section) => (
            <section key={section.categoryId} className="category-section">
              <h3 className="category-section-heading">
                {section.categoryName}{" "}
                <span className="category-count">({section.items.length})</span>
              </h3>
              <OffersGrid
                items={section.items}
                categories={categories}
                availableTargetProducts={availableTargetProducts}
                shoppingListQuantitiesByOfferId={
                  shoppingListQuantitiesByOfferId
                }
                addingOfferId={addingOfferId}
                mergeSourceProduct={mergeSourceProduct}
                isCorrectionSubmitting={isCorrectionSubmitting}
                onAddOfferToShoppingList={onAddOfferToShoppingList}
                onOpenHistory={onOpenHistory}
                onStartMerge={onStartMerge}
                onConfirmMerge={onConfirmMerge}
                onCancelMerge={onCancelMerge}
                onReassignCategory={onReassignCategory}
                onReassignOfferCategory={onReassignOfferCategory}
                onReassignOfferToProduct={onReassignOfferToProduct}
                onOpenCorrectionControls={onOpenCorrectionControls}
              />
            </section>
          ))}
        </div>
      ) : (
        <OffersGrid
          items={groups}
          categories={categories}
          availableTargetProducts={availableTargetProducts}
          shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
          addingOfferId={addingOfferId}
          mergeSourceProduct={mergeSourceProduct}
          isCorrectionSubmitting={isCorrectionSubmitting}
          onAddOfferToShoppingList={onAddOfferToShoppingList}
          onOpenHistory={onOpenHistory}
          onStartMerge={onStartMerge}
          onConfirmMerge={onConfirmMerge}
          onCancelMerge={onCancelMerge}
          onReassignCategory={onReassignCategory}
          onReassignOfferCategory={onReassignOfferCategory}
          onReassignOfferToProduct={onReassignOfferToProduct}
          onOpenCorrectionControls={onOpenCorrectionControls}
        />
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
  includeNonFood: boolean;
  allProducts: readonly ProductSummaryDto[];
  shoppingListQuantitiesByOfferId: ReadonlyMap<string, number>;
  addingOfferId: string | null;
  isCorrectionSubmitting: boolean;
  hasGlobalError: boolean;
  persistedStateRef?: MutableRefObject<OffersViewFilterState>;
  onToggleChain: (chainId: string) => void;
  onResetChains: () => void;
  onIncludeNonFoodChange: (include: boolean) => void;
  onAddOfferToShoppingList: (offer: OfferDto) => void | Promise<void>;
  onOpenHistory: (productId: string, productName: string) => void;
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
  includeNonFood,
  allProducts,
  shoppingListQuantitiesByOfferId,
  addingOfferId,
  isCorrectionSubmitting,
  hasGlobalError,
  persistedStateRef,
  onToggleChain,
  onResetChains,
  onIncludeNonFoodChange,
  onAddOfferToShoppingList,
  onOpenHistory,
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
  const [goodOffersOnly, setGoodOffersOnly] = useState<boolean>(
    () => persistedStateRef?.current.goodOffersOnly ?? false,
  );
  const [mergeSourceProduct, setMergeSourceProduct] = useState<{
    productId: string;
    productName: string;
  } | null>(null);

  useEffect(() => {
    if (persistedStateRef) {
      persistedStateRef.current = {
        window: activeWindow,
        selectedCategoryId,
        searchQuery,
        sortMode,
        goodOffersOnly,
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
        existing.items.push(group);
      } else {
        const section: CategorySection = {
          categoryId: group.categoryId,
          categoryName: group.categoryName,
          items: [group],
        };
        byId.set(group.categoryId, section);
        sections.push(section);
      }
    }
    return sections;
  }, [groups, deferredSortMode, deferredCategoryId]);

  const availableTargetProducts: TargetProductOption[] = useMemo(() => {
    const byId = new Map<string, TargetProductOption>();
    for (const product of allProducts) {
      byId.set(product.id, {
        productId: product.id,
        productName: product.name,
        categoryName: product.categoryName,
      });
    }
    for (const group of rawGroups) {
      if (!group.productId.startsWith("offer:") && !byId.has(group.productId)) {
        byId.set(group.productId, {
          productId: group.productId,
          productName: group.productName,
          categoryName: group.categoryName,
        });
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.productName.localeCompare(b.productName, "da-DK"),
    );
  }, [allProducts, rawGroups]);

  const resolvedActiveChainIds = useMemo(
    () => activeChainIds ?? chains.map((c) => c.id),
    [activeChainIds, chains],
  );

  const handleStartMerge = useCallback(
    (source: { productId: string; productName: string }) => {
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
        onSearchQueryChange={setSearchQuery}
        categories={categories}
        selectedCategoryId={selectedCategoryId}
        onCategoryChange={setSelectedCategoryId}
        sortMode={sortMode}
        onSortChange={setSortMode}
        goodOffersOnly={goodOffersOnly}
        onGoodOffersOnlyChange={setGoodOffersOnly}
        includeNonFood={includeNonFood}
        onIncludeNonFoodChange={onIncludeNonFoodChange}
      />

      <OffersResults
        activeWindow={activeWindow}
        activeChainIds={activeChainIds}
        isLoading={isLoading}
        groups={groups}
        groupedByCategory={groupedByCategory}
        categories={categories}
        availableTargetProducts={availableTargetProducts}
        shoppingListQuantitiesByOfferId={shoppingListQuantitiesByOfferId}
        addingOfferId={addingOfferId}
        mergeSourceProduct={mergeSourceProduct}
        isCorrectionSubmitting={isCorrectionSubmitting}
        onAddOfferToShoppingList={onAddOfferToShoppingList}
        onOpenHistory={onOpenHistory}
        onStartMerge={handleStartMerge}
        onConfirmMerge={handleConfirmMerge}
        onCancelMerge={handleCancelMerge}
        onReassignCategory={onReassignCategory}
        onReassignOfferCategory={onReassignOfferCategory}
        onReassignOfferToProduct={onReassignOfferToProduct}
        onOpenCorrectionControls={onOpenCorrectionControls}
      />
    </>
  );
});
