import { memo } from "react";
import type { ChainDto } from "../../shared/types.js";
import { ChainFilterBar } from "./ChainFilterBar.js";
import {
  type OfferSecondaryFilterControlsProps,
  SecondaryFilterControls,
} from "./FilterToolbar.js";
import { SheetModal } from "./SheetModal.js";

export interface OfferFilterSheetProps {
  chains: readonly ChainDto[];
  activeChainIds: readonly string[];
  defaultChainIds: readonly string[];
  onToggleChain: (chainId: string) => void;
  onResetChains: () => void;
  secondaryFilters: OfferSecondaryFilterControlsProps;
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
  secondaryFilters,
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

        <SecondaryFilterControls {...secondaryFilters} variant="sheet" />
      </div>
    </SheetModal>
  );
});
