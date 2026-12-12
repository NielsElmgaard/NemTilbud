import { memo, useEffect, useId, useRef, useState } from "react";
import type {
  CategoryDto,
  OfferSortMode,
} from "../../shared/types.js";

export const GOOD_OFFERS_TOOLTIP_TEXT =
  "Viser kun tilbud med enhedspris under 12 mdr. median (Godt eller Skarpt tilbud). Kræver mindst 3 målinger de seneste 12 mdr.";

export type ViewWindow = "current" | "upcoming";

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
        setIsGoodOffersTooltipOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isGoodOffersTooltipOpen]);

  return (
    <div className="filters-panel">
      <div className="filters-row">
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

        <label className="select-field">
          <span className="sr-only">Kategori</span>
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

        <label className="select-field">
          <span className="sr-only">Sortér efter</span>
          <select
            aria-label="Sortér efter"
            className="filter-select"
            value={sortMode}
            onChange={(event) =>
              onSortChange(event.target.value as OfferSortMode)
            }
          >
            <option value="category">Kategori</option>
            <option value="price_verdict">Bedste prisvurdering</option>
            <option value="unit_price">Laveste enhedspris</option>
            <option value="total_price">Laveste totalpris</option>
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
            i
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
      </div>
    </div>
  );
});
