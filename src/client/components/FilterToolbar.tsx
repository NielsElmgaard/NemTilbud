import { memo, useEffect, useId, useRef, useState } from "react";
import type {
  CategoryDto,
  ChainDto,
  OfferSortMode,
} from "../../shared/types.js";
import { sameChainSet } from "./ChainFilterBar.js";

export const GOOD_OFFERS_TOOLTIP_TEXT =
  "Viser kun tilbud med enhedspris under 12 mdr. median (Godt eller Skarpt tilbud). Kræver mindst 3 målinger de seneste 12 mdr.";

export const OFFER_SORT_OPTIONS: ReadonlyArray<{
  value: OfferSortMode;
  label: string;
}> = [
  { value: "category", label: "Kategori" },
  { value: "price_verdict", label: "Bedste prisvurdering" },
  { value: "unit_price", label: "Laveste enhedspris" },
  { value: "total_price", label: "Laveste totalpris" },
];

export type ViewWindow = "current" | "upcoming";

export interface ActiveFilterChip {
  id: string;
  label: string;
  onRemove: () => void;
}

export interface BuildActiveFilterChipsInput {
  categories: readonly CategoryDto[];
  selectedCategoryId: string;
  onCategoryChange: (categoryId: string) => void;
  goodOffersOnly: boolean;
  onGoodOffersOnlyChange: (goodOnly: boolean) => void;
  sortMode: OfferSortMode;
  onSortChange: (sortMode: OfferSortMode) => void;
  chains: readonly ChainDto[];
  activeChainIds: readonly string[];
  defaultChainIds: readonly string[];
  onResetChains: () => void;
  includeNonFood: boolean;
  defaultIncludeNonFood: boolean;
  onIncludeNonFoodChange: (include: boolean) => void;
}

/**
 * Build removable active filter chips for non-default Offer filters
 * (excluding validity window and search query q).
 */
export function buildActiveFilterChips({
  categories,
  selectedCategoryId,
  onCategoryChange,
  goodOffersOnly,
  onGoodOffersOnlyChange,
  sortMode,
  onSortChange,
  chains,
  activeChainIds,
  defaultChainIds,
  onResetChains,
  includeNonFood,
  defaultIncludeNonFood,
  onIncludeNonFoodChange,
}: BuildActiveFilterChipsInput): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  if (selectedCategoryId) {
    const categoryName =
      categories.find((c) => c.id === selectedCategoryId)?.name ??
      selectedCategoryId;
    chips.push({
      id: "category",
      label: `Kategori: ${categoryName}`,
      onRemove: () => onCategoryChange(""),
    });
  }

  if (goodOffersOnly) {
    chips.push({
      id: "good-offers",
      label: "Kun gode tilbud",
      onRemove: () => onGoodOffersOnlyChange(false),
    });
  }

  if (sortMode !== "category") {
    const sortLabel =
      OFFER_SORT_OPTIONS.find((option) => option.value === sortMode)?.label ??
      sortMode;
    chips.push({
      id: "sort",
      label: `Sortér: ${sortLabel}`,
      onRemove: () => onSortChange("category"),
    });
  }

  const chainsDiffersFromDefault =
    chains.length > 0 &&
    defaultChainIds.length > 0 &&
    !sameChainSet(activeChainIds, defaultChainIds);
  if (chainsDiffersFromDefault) {
    chips.push({
      id: "chains",
      label: `Kæder (${activeChainIds.length}/${chains.length})`,
      onRemove: onResetChains,
    });
  }

  if (includeNonFood !== defaultIncludeNonFood) {
    chips.push({
      id: "nonfood",
      label: includeNonFood ? "Vis nonfood-tilbud" : "Uden nonfood-tilbud",
      onRemove: () => onIncludeNonFoodChange(defaultIncludeNonFood),
    });
  }

  return chips;
}

const DESKTOP_FILTER_MEDIA_QUERY = "(min-width: 1024px)";

function matchesMediaQuery(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(query).matches;
}

/**
 * Subscribe to the >= 1024 px desktop filter breakpoint, defaulting to
 * mobile-first (< 1024 px) when window.matchMedia is unavailable.
 */
export function useIsDesktopFilters(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    matchesMediaQuery(DESKTOP_FILTER_MEDIA_QUERY),
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setIsDesktop(false);
      return;
    }

    const mediaQueryList = window.matchMedia(DESKTOP_FILTER_MEDIA_QUERY);
    setIsDesktop(mediaQueryList.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };

    if (typeof mediaQueryList.addEventListener === "function") {
      mediaQueryList.addEventListener("change", handleChange);
      return () => {
        mediaQueryList.removeEventListener("change", handleChange);
      };
    }

    mediaQueryList.addListener(handleChange);
    return () => {
      mediaQueryList.removeListener(handleChange);
    };
  }, []);

  return isDesktop;
}

export interface WindowToggleProps {
  window: ViewWindow;
  onWindowChange: (window: ViewWindow) => void;
}

/** Segmented toggle switching between current and upcoming Circular Offers. */
export const WindowToggle = memo(function WindowToggle({
  window: activeWindow,
  onWindowChange,
}: WindowToggleProps) {
  return (
    <div
      className="window-toggle"
      role="group"
      aria-label="Vælg tilbudsperiode"
    >
      <button
        type="button"
        className={`window-button${activeWindow === "current" ? " is-active" : ""}`}
        aria-pressed={activeWindow === "current"}
        onClick={() => onWindowChange("current")}
      >
        Denne uge
      </button>
      <button
        type="button"
        className={`window-button${activeWindow === "upcoming" ? " is-active" : ""}`}
        aria-pressed={activeWindow === "upcoming"}
        onClick={() => onWindowChange("upcoming")}
      >
        Næste uge
      </button>
    </div>
  );
});

export interface SecondaryFilterControlsProps {
  categories: readonly CategoryDto[];
  selectedCategoryId: string;
  onCategoryChange: (categoryId: string) => void;
  sortMode: OfferSortMode;
  onSortChange: (sortMode: OfferSortMode) => void;
  goodOffersOnly: boolean;
  onGoodOffersOnlyChange: (goodOnly: boolean) => void;
  includeNonFood: boolean;
  onIncludeNonFoodChange: (include: boolean) => void;
  variant?: "inline" | "sheet";
}

/** Shared Category, Sort, Good Offers, and Non-Food controls for desktop toolbar and mobile sheet. */
export const SecondaryFilterControls = memo(function SecondaryFilterControls({
  categories,
  selectedCategoryId,
  onCategoryChange,
  sortMode,
  onSortChange,
  goodOffersOnly,
  onGoodOffersOnlyChange,
  includeNonFood,
  onIncludeNonFoodChange,
  variant = "inline",
}: SecondaryFilterControlsProps) {
  const goodOffersTooltipId = useId();
  const [isGoodOffersTooltipOpen, setIsGoodOffersTooltipOpen] = useState(false);
  const goodOffersTooltipRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isGoodOffersTooltipOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        goodOffersTooltipRef.current &&
        !goodOffersTooltipRef.current.contains(event.target as Node)
      ) {
        setIsGoodOffersTooltipOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Dismiss only the open tooltip on Escape so a parent SheetModal stays open.
        event.stopImmediatePropagation();
        setIsGoodOffersTooltipOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isGoodOffersTooltipOpen]);

  const isSheet = variant === "sheet";

  return (
    <>
      <label className={isSheet ? "filter-sheet-field" : "select-field"}>
        <span className={isSheet ? "filter-sheet-label" : "sr-only"}>
          Kategori
        </span>
        <select
          aria-label="Kategori"
          className="filter-select"
          value={selectedCategoryId}
          onChange={(event) => onCategoryChange(event.target.value)}
        >
          <option value="">Alle kategorier</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
      </label>

      <label className={isSheet ? "filter-sheet-field" : "select-field"}>
        <span className={isSheet ? "filter-sheet-label" : "sr-only"}>
          Sortér efter
        </span>
        <select
          aria-label="Sortér efter"
          className="filter-select"
          value={sortMode}
          onChange={(event) =>
            onSortChange(event.target.value as OfferSortMode)
          }
        >
          {OFFER_SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <div className="toggle-with-tooltip" ref={goodOffersTooltipRef}>
        <label className="toggle-label toggle-good-offers">
          <input
            type="checkbox"
            checked={goodOffersOnly}
            aria-describedby={goodOffersTooltipId}
            onChange={(event) => onGoodOffersOnlyChange(event.target.checked)}
          />
          Kun gode tilbud
        </label>
        <button
          type="button"
          className="info-tooltip-trigger"
          aria-label="Hvad betyder Kun gode tilbud?"
          aria-describedby={goodOffersTooltipId}
          aria-expanded={isGoodOffersTooltipOpen}
          onClick={() => setIsGoodOffersTooltipOpen((prev) => !prev)}
        >
          <span className="info-tooltip-trigger-icon" aria-hidden="true">
            i
          </span>
        </button>
        <span
          id={goodOffersTooltipId}
          role="tooltip"
          className={`info-tooltip-popover${isGoodOffersTooltipOpen ? " is-open" : ""}`}
        >
          {GOOD_OFFERS_TOOLTIP_TEXT}
        </span>
      </div>

      <label className="toggle-label">
        <input
          type="checkbox"
          checked={includeNonFood}
          onChange={(event) => onIncludeNonFoodChange(event.target.checked)}
        />
        Vis nonfood-tilbud
      </label>
    </>
  );
});

export interface FilterToolbarProps {
  window: ViewWindow;
  onWindowChange: (window: ViewWindow) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  categories: readonly CategoryDto[];
  selectedCategoryId: string;
  onCategoryChange: (categoryId: string) => void;
  sortMode: OfferSortMode;
  onSortChange: (sortMode: OfferSortMode) => void;
  goodOffersOnly: boolean;
  onGoodOffersOnlyChange: (goodOnly: boolean) => void;
  includeNonFood: boolean;
  onIncludeNonFoodChange: (include: boolean) => void;
}

/** Inline desktop filter toolbar (>= 1024 px). */
export const FilterToolbar = memo(function FilterToolbar({
  window: activeWindow,
  onWindowChange,
  searchQuery,
  onSearchQueryChange,
  categories,
  selectedCategoryId,
  onCategoryChange,
  sortMode,
  onSortChange,
  goodOffersOnly,
  onGoodOffersOnlyChange,
  includeNonFood,
  onIncludeNonFoodChange,
}: FilterToolbarProps) {
  return (
    <div className="filters-panel">
      <div className="filters-row">
        <WindowToggle window={activeWindow} onWindowChange={onWindowChange} />

        <div className="search-wrap">
          <input
            type="search"
            className="search-input"
            aria-label="Søg i tilbud"
            placeholder="Søg produkt, mærke, kategori..."
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
          />
        </div>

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
        />
      </div>
    </div>
  );
});
