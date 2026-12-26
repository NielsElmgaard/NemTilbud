import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { computeOfferCheckoutCost } from "../../shared/checkout-pricing.js";
import type {
  ChainDto,
  ClearShoppingListScope,
  ShoppingListEntryDto,
  ShoppingListSummaryDto,
} from "../../shared/types.js";
import { formatDanishPrice, formatUnitPrice } from "../format.js";
import {
  computeShoppingListEstimate,
  formatOmittedEntriesNote,
  formatShoppingListAsText,
  groupShoppingListEntries,
} from "../shopping-list-export.js";
import { MemberRequirementMarker } from "./MemberRequirementMarker.js";
import { NextWeekWarningBadge } from "./NextWeekWarningBadge.js";
import { OverflowMenu, type OverflowMenuItem } from "./OverflowMenu.js";

export interface ShoppingListViewProps {
  entries: ShoppingListEntryDto[];
  summary: ShoppingListSummaryDto;
  chains?: ChainDto[];
  isBusy?: boolean;
  onAddFreeText: (label: string) => Promise<void>;
  onUpdateQuantity: (id: number, quantity: number) => Promise<void>;
  onToggleChecked: (id: number, checked: boolean) => Promise<void>;
  onDeleteEntry: (id: number) => Promise<void>;
  onClearEntries: (scope: ClearShoppingListScope) => Promise<void>;
  onEditEntry?: (entry: ShoppingListEntryDto) => void;
}

interface ShoppingListItemRowProps {
  entry: ShoppingListEntryDto;
  isBusy: boolean;
  onUpdateQuantity: (id: number, quantity: number) => Promise<void>;
  onToggleChecked: (id: number, checked: boolean) => Promise<void>;
  onDeleteEntry: (id: number) => Promise<void>;
  onEditEntry?: (entry: ShoppingListEntryDto) => void;
}

function ShoppingListItemRow({
  entry,
  isBusy,
  onUpdateQuantity,
  onToggleChecked,
  onDeleteEntry,
  onEditEntry,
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
    ? computeOfferCheckoutCost(
        offer.totalPrice,
        entry.quantity,
        offer.minBuyQuantity,
      ).checkoutTotal
    : null;

  const showEstimatedLineTotal =
    offer !== null && estimatedTotal !== null && entry.quantity > 1;

  const rowDetails = (
    <>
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
          <MemberRequirementMarker requirement={offer.memberRequirement} />
          {showEstimatedLineTotal && estimatedTotal !== null ? (
            <span className="shopping-list-line-total">
              I alt: {formatDanishPrice(estimatedTotal)}
            </span>
          ) : null}
        </div>
      ) : null}

      {offer &&
      (offer.minBuyQuantity > 1 ||
        offer.isExpired ||
        (offer.isUpcoming && !offer.isExpired)) ? (
        <div className="shopping-list-signals">
          {offer.minBuyQuantity > 1 ? (
            <span className="multibuy-badge multibuy-badge-sm">
              Min. {offer.minBuyQuantity} stk.
            </span>
          ) : null}
          {offer.isUpcoming && !offer.isExpired ? (
            <span className="upcoming-badge">Næste uge</span>
          ) : null}
          {offer.isExpired ? (
            <span className="expired-badge">Udløbet</span>
          ) : null}
        </div>
      ) : null}
    </>
  );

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
          {onEditEntry ? (
            <button
              type="button"
              className="shopping-list-edit-trigger"
              onClick={() => onEditEntry(entry)}
            >
              <div className="shopping-list-title-row">
                <div className="shopping-list-title">{entry.label}</div>
                <span className="shopping-list-edit-chevron" aria-hidden="true">
                  ›
                </span>
              </div>
              {rowDetails}
            </button>
          ) : (
            <>
              <div className="shopping-list-title">{entry.label}</div>
              {rowDetails}
            </>
          )}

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

const VIEW_MODE_STORAGE_KEY = "nemtilbud:shopping-list-view-mode";
type ShoppingListViewMode = "grouped" | "flat";

function readPersistedViewMode(): ShoppingListViewMode {
  try {
    const raw = window.localStorage?.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === "flat" ? "flat" : "grouped";
  } catch {
    return "grouped";
  }
}

function writePersistedViewMode(mode: ShoppingListViewMode): void {
  try {
    window.localStorage?.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors (private mode / restricted context).
  }
}

export function ShoppingListView({
  entries,
  summary,
  chains = [],
  isBusy = false,
  onAddFreeText,
  onUpdateQuantity,
  onToggleChecked,
  onDeleteEntry,
  onClearEntries,
  onEditEntry,
}: ShoppingListViewProps) {
  const [freeTextLabel, setFreeTextLabel] = useState("");
  const [isSubmittingFreeText, setIsSubmittingFreeText] = useState(false);
  const [viewMode, setViewMode] = useState<ShoppingListViewMode>(() =>
    readPersistedViewMode(),
  );
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const showCopyFeedback = (message: string) => {
    setCopyFeedback(message);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyFeedback(null);
      copyTimerRef.current = null;
    }, 2500);
  };

  const handleViewModeChange = (nextMode: ShoppingListViewMode) => {
    setViewMode(nextMode);
    writePersistedViewMode(nextMode);
  };

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  };

  const uncheckedEntries = useMemo(
    () => entries.filter((entry) => !entry.checked),
    [entries],
  );
  const checkedEntries = useMemo(
    () => entries.filter((entry) => entry.checked),
    [entries],
  );
  const groupedUnchecked = useMemo(
    () => groupShoppingListEntries(uncheckedEntries, chains),
    [uncheckedEntries, chains],
  );
  const estimate = useMemo(
    () => computeShoppingListEstimate(uncheckedEntries),
    [uncheckedEntries],
  );

  const canExport = !isBusy && uncheckedEntries.length > 0;
  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleCopyList = async () => {
    const text = formatShoppingListAsText(uncheckedEntries, chains);
    if (!text) {
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) {
        showCopyFeedback("Kunne ikke kopiere listen");
        return;
      }
      await navigator.clipboard.writeText(text);
      showCopyFeedback("Liste kopieret");
    } catch {
      showCopyFeedback("Kunne ikke kopiere listen");
    }
  };

  const handleShareList = async () => {
    if (!canShare) {
      return;
    }
    const text = formatShoppingListAsText(uncheckedEntries, chains);
    if (!text) {
      return;
    }
    try {
      await navigator.share({ title: "Indkøbsliste", text });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      showCopyFeedback("Kunne ikke dele listen");
    }
  };

  const menuItems: OverflowMenuItem[] = [
    {
      label: "Kopiér liste",
      disabled: !canExport,
      onSelect: () => void handleCopyList(),
    },
    ...(canShare
      ? [
          {
            label: "Del liste",
            disabled: !canExport,
            onSelect: () => void handleShareList(),
          },
        ]
      : []),
    {
      label: "Ryd afkrydsede",
      disabled: isBusy || summary.checkedEntries === 0,
      onSelect: () => void onClearEntries("checked"),
    },
    {
      label: "Ryd alle",
      className: "shopping-list-overflow-danger",
      disabled: isBusy || summary.totalEntries === 0,
      onSelect: () => void onClearEntries("all"),
    },
  ];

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

        <OverflowMenu
          ariaLabel="Flere handlinger"
          wrapperClassName="shopping-list-menu-wrap"
          buttonClassName="shopping-list-overflow-button"
          menuClassName="shopping-list-overflow-menu"
          disabled={isBusy}
          items={menuItems}
        />
      </div>

      {copyFeedback ? (
        <p role="status" aria-live="polite" className="shopping-list-copy-status">
          {copyFeedback}
        </p>
      ) : null}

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
        <>
          <div className="shopping-list-toolbar">
            {estimate.pricedCount > 0 ? (
              <p className="shopping-list-estimate">
                <span className="shopping-list-estimate-total">
                  Est. total: {formatDanishPrice(estimate.total)}
                </span>
                {estimate.omittedCount > 0 ? (
                  <span className="shopping-list-estimate-note">
                    {" "}
                    (ekskl. {formatOmittedEntriesNote(estimate.omittedCount)})
                  </span>
                ) : null}
              </p>
            ) : estimate.omittedCount > 0 ? (
              <p className="shopping-list-estimate">
                <span className="shopping-list-estimate-note">
                  Ingen estimeret pris ({formatOmittedEntriesNote(estimate.omittedCount)})
                </span>
              </p>
            ) : null}

            <div
              className="window-toggle shopping-list-view-toggle"
              role="group"
              aria-label="Visning"
            >
              <button
                type="button"
                className={`window-button shopping-list-view-button ${
                  viewMode === "grouped" ? "is-active" : ""
                }`}
                aria-pressed={viewMode === "grouped"}
                onClick={() => handleViewModeChange("grouped")}
              >
                Pr. kæde
              </button>
              <button
                type="button"
                className={`window-button shopping-list-view-button ${
                  viewMode === "flat" ? "is-active" : ""
                }`}
                aria-pressed={viewMode === "flat"}
                onClick={() => handleViewModeChange("flat")}
              >
                Flad
              </button>
            </div>
          </div>

          <div className="shopping-list-sections">
            {viewMode === "grouped" ? (
              groupedUnchecked.map((group) => {
                const isExpanded = !collapsedGroupKeys.has(group.key);
                return (
                  <div key={group.key} className="shopping-list-group">
                    <h3 className="shopping-list-group-heading">
                      <button
                        type="button"
                        className="shopping-list-group-toggle"
                        aria-expanded={isExpanded}
                        onClick={() => toggleGroupCollapsed(group.key)}
                      >
                        <span className="shopping-list-group-label">
                          {group.color ? (
                            <span
                              className="chain-dot"
                              style={{ backgroundColor: group.color }}
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>{group.name}</span>{" "}
                          <span className="category-count">
                            ({group.entries.length})
                          </span>
                        </span>
                        <span className="shopping-list-group-meta">
                          {group.pricedCount > 0 ? (
                            <span className="shopping-list-group-subtotal">
                              {formatDanishPrice(group.subtotal)}
                            </span>
                          ) : null}
                          <span
                            className="shopping-list-group-chevron"
                            aria-hidden="true"
                          >
                            {isExpanded ? "▾" : "▸"}
                          </span>
                        </span>
                      </button>
                    </h3>
                    {isExpanded ? (
                      <ul className="shopping-list-items">
                        {group.entries.map((entry) => (
                          <ShoppingListItemRow
                            key={entry.id}
                            entry={entry}
                            isBusy={isBusy}
                            onUpdateQuantity={onUpdateQuantity}
                            onToggleChecked={onToggleChecked}
                            onDeleteEntry={onDeleteEntry}
                            onEditEntry={onEditEntry}
                          />
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })
            ) : uncheckedEntries.length > 0 ? (
              (() => {
                const isExpanded = !collapsedGroupKeys.has("flat-unchecked");
                return (
                  <div className="shopping-list-group">
                    <h3 className="shopping-list-group-heading">
                      <button
                        type="button"
                        className="shopping-list-group-toggle"
                        aria-expanded={isExpanded}
                        onClick={() => toggleGroupCollapsed("flat-unchecked")}
                      >
                        <span className="shopping-list-group-label">
                          <span>Skal købes</span>{" "}
                          <span className="category-count">
                            ({uncheckedEntries.length})
                          </span>
                        </span>
                        <span
                          className="shopping-list-group-chevron"
                          aria-hidden="true"
                        >
                          {isExpanded ? "▾" : "▸"}
                        </span>
                      </button>
                    </h3>
                    {isExpanded ? (
                      <ul className="shopping-list-items">
                        {uncheckedEntries.map((entry) => (
                          <ShoppingListItemRow
                            key={entry.id}
                            entry={entry}
                            isBusy={isBusy}
                            onUpdateQuantity={onUpdateQuantity}
                            onToggleChecked={onToggleChecked}
                            onDeleteEntry={onDeleteEntry}
                            onEditEntry={onEditEntry}
                          />
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })()
            ) : null}

            {checkedEntries.length > 0 ? (
              (() => {
                const isExpanded = !collapsedGroupKeys.has("checked");
                return (
                  <div className="shopping-list-group">
                    <h3 className="shopping-list-group-heading">
                      <button
                        type="button"
                        className="shopping-list-group-toggle"
                        aria-expanded={isExpanded}
                        onClick={() => toggleGroupCollapsed("checked")}
                      >
                        <span className="shopping-list-group-label">
                          <span>Afkrydsede</span>{" "}
                          <span className="category-count">
                            ({checkedEntries.length})
                          </span>
                        </span>
                        <span
                          className="shopping-list-group-chevron"
                          aria-hidden="true"
                        >
                          {isExpanded ? "▾" : "▸"}
                        </span>
                      </button>
                    </h3>
                    {isExpanded ? (
                      <ul className="shopping-list-items">
                        {checkedEntries.map((entry) => (
                          <ShoppingListItemRow
                            key={entry.id}
                            entry={entry}
                            isBusy={isBusy}
                            onUpdateQuantity={onUpdateQuantity}
                            onToggleChecked={onToggleChecked}
                            onDeleteEntry={onDeleteEntry}
                            onEditEntry={onEditEntry}
                          />
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })()
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
