import { useState } from "react";
import type { NextWeekWarningDto } from "../../shared/types.js";
import {
  formatDanishDate,
  formatDanishPrice,
  formatUnitPrice,
  getChainBadgeStyle,
} from "../format.js";

export interface NextWeekWarningBadgeProps {
  warning: NextWeekWarningDto;
  defaultExpanded?: boolean;
}

export function NextWeekWarningBadge({
  warning,
  defaultExpanded = false,
}: NextWeekWarningBadgeProps) {
  const [isOpen, setIsOpen] = useState(defaultExpanded);

  const isProductWarning = warning.kind === "product";
  const startDate = formatDanishDate(warning.upcomingValidFrom);
  const upcomingUnitPrice = formatUnitPrice(
    warning.upcomingUnitPriceMin,
    warning.upcomingUnitPriceMax,
    warning.upcomingStandardUnit,
  );
  const savingsText = formatUnitPrice(
    warning.savingsPerUnit,
    warning.savingsPerUnit,
    warning.upcomingStandardUnit,
  );
  const roundedPercent = Math.round(warning.savingsPercent);

  const triggerLabel = isProductWarning
    ? "Vent – billigere snart"
    : "Tip: Billigere i kategorien";

  const upcomingProductLabel =
    warning.upcomingProductName ?? warning.upcomingTitle;

  return (
    <div
      className={`next-week-warning ${
        isProductWarning
          ? "next-week-warning--product"
          : "next-week-warning--category"
      }`}
    >
      <button
        type="button"
        className="next-week-warning-toggle"
        data-warning-kind={warning.kind}
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <span className="next-week-warning-label">
          <span className="next-week-warning-indicator" aria-hidden="true">
            {isProductWarning ? "!" : "i"}
          </span>
          <span>{triggerLabel}</span>
          {roundedPercent > 0 ? (
            <span className="next-week-warning-percent">
              -{roundedPercent}%
            </span>
          ) : null}
        </span>
        <span className="next-week-warning-chevron" aria-hidden="true">
          {isOpen ? "▲" : "▼"}
        </span>
      </button>

      {isOpen ? (
        <div className="next-week-warning-details">
          <p className="next-week-warning-context">
            {isProductWarning
              ? "Samme vare kommer billigere:"
              : `Billigere alternativ i kategorien: ${upcomingProductLabel}`}
          </p>

          <div className="next-week-warning-row">
            <span
              className="chain-badge chain-badge-sm"
              style={getChainBadgeStyle(warning.upcomingChainColor)}
            >
              {warning.upcomingChainName}
            </span>
            <span className="next-week-warning-date">Fra {startDate}</span>
          </div>

          <div className="next-week-warning-pricing">
            {upcomingUnitPrice ? (
              <strong className="next-week-warning-unit-price">
                {upcomingUnitPrice}
              </strong>
            ) : null}
            <span className="next-week-warning-total">
              {formatDanishPrice(warning.upcomingTotalPrice)}
              {warning.upcomingPackSizeDisplay
                ? ` · ${warning.upcomingPackSizeDisplay}`
                : ""}
            </span>
            {warning.upcomingMinBuyQuantity > 1 ? (
              <span className="multibuy-badge multibuy-badge-sm">
                Min. {warning.upcomingMinBuyQuantity} stk.
              </span>
            ) : null}
          </div>

          {savingsText ? (
            <p className="next-week-warning-savings">
              Spar {savingsText}
              {roundedPercent > 0 ? ` (${roundedPercent}%)` : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
