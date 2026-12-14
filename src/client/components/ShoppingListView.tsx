import { type FormEvent, useEffect, useRef, useState } from "react";
import type {
  ClearShoppingListScope,
  ShoppingListEntryDto,
  ShoppingListSummaryDto,
} from "../../shared/types.js";
import { formatDanishPrice, formatUnitPrice } from "../format.js";
import { NextWeekWarningBadge } from "./NextWeekWarningBadge.js";

export interface ShoppingListViewProps {
  entries: ShoppingListEntryDto[];
  summary: ShoppingListSummaryDto;
  isBusy?: boolean;
  onAddFreeText: (label: string) => Promise<void>;
  onUpdateQuantity: (id: number, quantity: number) => Promise<void>;
  onToggleChecked: (id: number, checked: boolean) => Promise<void>;
  onDeleteEntry: (id: number) => Promise<void>;
  onClearEntries: (scope: ClearShoppingListScope) => Promise<void>;
}

function computeEstimatedCheckoutTotal(
  totalPrice: number,
  quantity: number,
  minBuyQuantity: number,
): number {
  const safeMinBuy = Math.max(1, minBuyQuantity);
  const bundles = Math.ceil(quantity / safeMinBuy);
  return Math.round(bundles * totalPrice * 100) / 100;
}

interface ShoppingListItemRowProps {
  entry: ShoppingListEntryDto;
  isBusy: boolean;
  onUpdateQuantity: (id: number, quantity: number) => Promise<void>;
  onToggleChecked: (id: number, checked: boolean) => Promise<void>;
  onDeleteEntry: (id: number) => Promise<void>;
}

function ShoppingListItemRow({
  entry,
  isBusy,
  onUpdateQuantity,
  onToggleChecked,
  onDeleteEntry,
}: ShoppingListItemRowProps) {
  const offer = entry.selectedOffer;
  const formattedUnitPrice = offer
    ? formatUnitPrice(
        offer.unitPriceMin,
        offer.unitPriceMax,
        offer.standardUnit,
      )
    : null;

  const estimatedTotal = offer
    ? computeEstimatedCheckoutTotal(
        offer.totalPrice,
        entry.quantity,
        offer.minBuyQuantity,
      )
    : null;

  const showEstimatedLineTotal =
    offer !== null &&
    estimatedTotal !== null &&
    Math.abs(estimatedTotal - offer.totalPrice) >= 0.005;

  return (
    <li
      className={`shopping-list-item ${entry.checked ? "is-checked" : ""}`}
      data-entry-kind={entry.kind}
    >
      <div className="shopping-list-item-main">
        <label className="shopping-list-check-wrap">
          <input
            type="checkbox"
            className="shopping-list-checkbox"
            checked={entry.checked}
            disabled={isBusy}
            aria-label={`Marker ${entry.label} som købt`}
            onChange={(event) =>
              void onToggleChecked(entry.id, event.target.checked)
            }
          />
        </label>

        <div className="shopping-list-content">
          <div className="shopping-list-title">{entry.label}</div>

          {offer ? (
            <div className="shopping-list-meta">
              <span className="shopping-list-chain-meta">
                <span
                  className="chain-dot"
                  style={{ backgroundColor: offer.chainColor }}
                  aria-hidden="true"
                />
                <span>{offer.chainName}</span>
              </span>
              <span className="shopping-list-price">
                {formatDanishPrice(offer.totalPrice)}
              </span>
              {formattedUnitPrice ? (
                <span className="unit-price-pill">{formattedUnitPrice}</span>
              ) : null}
              {offer.packSizeDisplay ? (
                <span className="pack-size">{offer.packSizeDisplay}</span>
              ) : null}
              {showEstimatedLineTotal && estimatedTotal !== null ? (
                <span className="shopping-list-line-total">
                  I alt: {formatDanishPrice(estimatedTotal)}
                </span>
              ) : null}
            </div>
          ) : null}

          {offer && (offer.minBuyQuantity > 1 || offer.isExpired) ? (
            <div className="shopping-list-signals">
              {offer.minBuyQuantity > 1 ? (
                <span className="multibuy-badge multibuy-badge-sm">
                  Min. {offer.minBuyQuantity} stk.
                </span>
              ) : null}
              {offer.isExpired ? (
                <span className="expired-badge">Udløbet</span>
              ) : null}
            </div>
          ) : null}

          {entry.nextWeekWarning ? (
            <div className="shopping-list-warning-wrap">
              <NextWeekWarningBadge warning={entry.nextWeekWarning} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="shopping-list-controls">
        <div
          className="quantity-stepper"
          role="group"
          aria-label={`Antal for ${entry.label}`}
        >
          <button
            type="button"
            className="quantity-button"
            aria-label={`Mindsk antal for ${entry.label}`}
            disabled={isBusy || entry.quantity <= 1}
            onClick={() =>
              void onUpdateQuantity(entry.id, Math.max(1, entry.quantity - 1))
            }
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
            </svg>
          </button>
          <span className="quantity-value">{entry.quantity} stk.</span>
          <button
            type="button"
            className="quantity-button"
            aria-label={`Øg antal for ${entry.label}`}
            disabled={isBusy}
            onClick={() => void onUpdateQuantity(entry.id, entry.quantity + 1)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          className="remove-entry-button"
          aria-label={`Fjern ${entry.label}`}
          disabled={isBusy}
          onClick={() => void onDeleteEntry(entry.id)}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 6h18" />
            <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
            <path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" />
          </svg>
        </button>
      </div>
    </li>
  );
}

export function ShoppingListView({
  entries,
  summary,
  isBusy = false,
  onAddFreeText,
  onUpdateQuantity,
  onToggleChecked,
  onDeleteEntry,
  onClearEntries,
}: ShoppingListViewProps) {
  const [freeTextLabel, setFreeTextLabel] = useState("");
  const [isSubmittingFreeText, setIsSubmittingFreeText] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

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
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen]);

  const handleClearFromMenu = (scope: ClearShoppingListScope) => {
    setIsMenuOpen(false);
    void onClearEntries(scope);
  };

  const uncheckedEntries = entries.filter((entry) => !entry.checked);
  const checkedEntries = entries.filter((entry) => entry.checked);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = freeTextLabel.trim();
    if (!trimmed) {
      return;
    }
    setIsSubmittingFreeText(true);
    try {
      await onAddFreeText(trimmed);
      setFreeTextLabel("");
    } finally {
      setIsSubmittingFreeText(false);
    }
  };

  return (
    <section
      className="shopping-list-view"
      aria-labelledby="shopping-list-heading"
    >
      <div className="shopping-list-header">
        <div>
          <h2 id="shopping-list-heading" className="section-heading">
            Indkøbsliste ({summary.totalEntries})
          </h2>
          <p className="shopping-list-summary">
            {summary.uncheckedEntries} tilbage · {summary.checkedEntries} købt
            {summary.warningCount > 0
              ? ` · ${summary.warningCount} ${
                  summary.warningCount === 1
                    ? "prisadvarsel"
                    : "prisadvarsler"
                }`
              : ""}
          </p>
        </div>

        <div className="shopping-list-menu-wrap" ref={menuWrapRef}>
          <button
            type="button"
            className="sheet-overflow-button shopping-list-overflow-button"
            aria-label="Flere handlinger"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            disabled={isBusy}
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
            <div
              className="sheet-overflow-menu shopping-list-overflow-menu"
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                className="sheet-overflow-item"
                disabled={isBusy || summary.checkedEntries === 0}
                onClick={() => handleClearFromMenu("checked")}
              >
                Ryd afkrydsede
              </button>
              <button
                type="button"
                role="menuitem"
                className="sheet-overflow-item shopping-list-overflow-danger"
                disabled={isBusy || summary.totalEntries === 0}
                onClick={() => handleClearFromMenu("all")}
              >
                Ryd alle
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <form
        className="shopping-list-add-form"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <label htmlFor="free-text-entry-input" className="sr-only">
          Tilføj fritekst-vare
        </label>
        <input
          id="free-text-entry-input"
          type="text"
          className="search-input shopping-list-input"
          placeholder="Tilføj vare (f.eks. bagepapir eller gær)..."
          value={freeTextLabel}
          onChange={(event) => setFreeTextLabel(event.target.value)}
          disabled={isSubmittingFreeText}
        />
        <button
          type="submit"
          className="refresh-button shopping-list-submit"
          aria-label="Tilføj"
          disabled={isSubmittingFreeText || freeTextLabel.trim().length === 0}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </form>

      {entries.length === 0 ? (
        <div className="empty-state">
          Din indkøbsliste er tom. Tilføj tilbud fra tilbudsoversigten eller
          skriv en vare ovenfor.
        </div>
      ) : (
        <div className="shopping-list-sections">
          {uncheckedEntries.length > 0 ? (
            <div className="shopping-list-group">
              <h3 className="shopping-list-group-heading">
                Skal købes{" "}
                <span className="category-count">
                  ({uncheckedEntries.length})
                </span>
              </h3>
              <ul className="shopping-list-items">
                {uncheckedEntries.map((entry) => (
                  <ShoppingListItemRow
                    key={entry.id}
                    entry={entry}
                    isBusy={isBusy}
                    onUpdateQuantity={onUpdateQuantity}
                    onToggleChecked={onToggleChecked}
                    onDeleteEntry={onDeleteEntry}
                  />
                ))}
              </ul>
            </div>
          ) : null}

          {checkedEntries.length > 0 ? (
            <div className="shopping-list-group">
              <h3 className="shopping-list-group-heading">
                Afkrydsede{" "}
                <span className="category-count">
                  ({checkedEntries.length})
                </span>
              </h3>
              <ul className="shopping-list-items">
                {checkedEntries.map((entry) => (
                  <ShoppingListItemRow
                    key={entry.id}
                    entry={entry}
                    isBusy={isBusy}
                    onUpdateQuantity={onUpdateQuantity}
                    onToggleChecked={onToggleChecked}
                    onDeleteEntry={onDeleteEntry}
                  />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
