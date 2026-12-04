import { type FormEvent, useState } from "react";
import type {
  ClearShoppingListScope,
  ShoppingListEntryDto,
  ShoppingListSummaryDto,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  getChainBadgeStyle,
} from "../format.js";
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
          <div className="shopping-list-badges">
            {offer ? (
              <>
                <span
                  className="chain-badge chain-badge-sm"
                  style={getChainBadgeStyle(offer.chainColor)}
                >
                  {offer.chainName}
                </span>
                {offer.minBuyQuantity > 1 ? (
                  <span className="multibuy-badge multibuy-badge-sm">
                    Min. {offer.minBuyQuantity} stk.
                  </span>
                ) : null}
                {offer.isUpcoming ? (
                  <span className="upcoming-badge">Kommende</span>
                ) : null}
                {offer.isExpired ? (
                  <span className="expired-badge">Udløbet</span>
                ) : null}
                {entry.categoryName ? (
                  <span className="category-pill">{entry.categoryName}</span>
                ) : null}
              </>
            ) : (
              <span className="freetext-badge">Fritekst</span>
            )}
          </div>

          <div className="shopping-list-title">{entry.label}</div>

          {offer ? (
            <div className="shopping-list-pricing">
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
            −
          </button>
          <span className="quantity-value">{entry.quantity} stk.</span>
          <button
            type="button"
            className="quantity-button"
            aria-label={`Øg antal for ${entry.label}`}
            disabled={isBusy}
            onClick={() => void onUpdateQuantity(entry.id, entry.quantity + 1)}
          >
            +
          </button>
        </div>

        <button
          type="button"
          className="remove-entry-button"
          aria-label={`Fjern ${entry.label}`}
          disabled={isBusy}
          onClick={() => void onDeleteEntry(entry.id)}
        >
          Fjern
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

        <div className="shopping-list-bulk-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={isBusy || summary.checkedEntries === 0}
            onClick={() => void onClearEntries("checked")}
          >
            Ryd afkrydsede
          </button>
          <button
            type="button"
            className="secondary-button danger-button"
            disabled={isBusy || summary.totalEntries === 0}
            onClick={() => void onClearEntries("all")}
          >
            Ryd alle
          </button>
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
          disabled={isSubmittingFreeText || freeTextLabel.trim().length === 0}
        >
          Tilføj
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
