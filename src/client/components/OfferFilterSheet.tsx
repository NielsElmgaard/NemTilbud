import { memo } from "react";
import type {
  CategoryDto,
  ChainDto,
  OfferSortMode,
} from "../../shared/types.js";
import { ChainFilterBar } from "./ChainFilterBar.js";
import { SecondaryFilterControls } from "./FilterToolbar.js";
import { SheetModal } from "./SheetModal.js";

export interface OfferFilterSheetProps {
  chains: readonly ChainDto[];
  activeChainIds: readonly string[];
  defaultChainIds: readonly string[];
  onToggleChain: (chainId: string) => void;
  onResetChains: () => void;
  categories: readonly CategoryDto[];
  selectedCategoryId: string;
  onCategoryChange: (categoryId: string) => void;
  sortMode: OfferSortMode;
  onSortChange: (sortMode: OfferSortMode) => void;
  goodOffersOnly: boolean;
  onGoodOffersOnlyChange: (goodOnly: boolean) => void;
  includeNonFood: boolean;
  onIncludeNonFoodChange: (include: boolean) => void;
  hasActiveNonDefaultFilters: boolean;
  onResetAllFilters: () => void;
  liveResultCount: number;
  onClose: () => void;
}

/** Live-updating mobile/tablet (< 1024 px) filter SheetModal for the Offers view. */
export const OfferFilterSheet = memo(function OfferFilterSheet({
  chains,
  activeChainIds,
  defaultChainIds,
  onToggleChain,
  onResetChains,
  categories,
  selectedCategoryId,
  onCategoryChange,
  sortMode,
  onSortChange,
  goodOffersOnly,
  onGoodOffersOnlyChange,
  includeNonFood,
  onIncludeNonFoodChange,
  hasActiveNonDefaultFilters,
  onResetAllFilters,
  liveResultCount,
  onClose,
}: OfferFilterSheetProps) {
  return (
    <SheetModal
      title="Filtre"
      className="filter-sheet"
      headerActions={
        hasActiveNonDefaultFilters ? (
          <button
            type="button"
            className="sheet-reset-button"
            onClick={onResetAllFilters}
          >
            Nulstil
          </button>
        ) : undefined
      }
      footer={
        <button
          type="button"
          className="filter-sheet-apply-button"
          onClick={onClose}
        >
          Vis {liveResultCount} tilbud
        </button>
      }
      onClose={onClose}
    >
      <div className="filter-sheet-fields">
        <ChainFilterBar
          chains={chains}
          activeChainIds={activeChainIds}
          defaultChainIds={defaultChainIds}
          onToggleChain={onToggleChain}
          onResetToDefaults={onResetChains}
          showResetButton={false}
          variant="sheet"
        />

        <SecondaryFilterControls
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          onCategoryChange={onCategoryChange}
          sortMode={sortMode}
          onSortChange={onSortChange}
          goodOffersOnly={goodOffersOnly}
          onGoodOffersOnlyChange={onGoodOffersOnlyChange}
          includeNonFood={includeNonFood}
          onIncludeNonFoodChange={onIncludeNonFoodChange}
          variant="sheet"
        />
      </div>
    </SheetModal>
  );
});
