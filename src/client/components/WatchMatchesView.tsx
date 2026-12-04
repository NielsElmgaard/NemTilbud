import { useState } from "react";
import type { WatchMatchDto } from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  formatValidityWindow,
} from "../format.js";

export interface WatchMatchesViewProps {
  matches: WatchMatchDto[];
  unreadCount: number;
  isBusy: boolean;
  convertingMatchId: number | null;
  shoppingListQuantitiesByOfferId: Map<string, number>;
  onMarkSeen: (matchId: number) => void;
  onMarkAllSeen: () => void;
  onAddMatchToShoppingList: (matchId: number) => void;
}

function formatConditionSummary(match: WatchMatchDto): string {
  if (
    match.watchConditionType === "max_total_price" &&
    match.watchThresholdValue !== null
  ) {
    return `Maks. ${formatDanishPrice(match.watchThresholdValue)}`;
  }
  if (
    match.watchConditionType === "max_unit_price" &&
    match.watchThresholdValue !== null &&
    match.watchThresholdUnit !== null
  ) {
    return `Maks. ${formatDanishPrice(match.watchThresholdValue).replace(" kr.", "")} kr/${match.watchThresholdUnit}`;
  }
  return "Alle tilbud";
}

export function WatchMatchesView({
  matches,
  unreadCount,
  isBusy,
  convertingMatchId,
  shoppingListQuantitiesByOfferId,
  onMarkSeen,
  onMarkAllSeen,
  onAddMatchToShoppingList,
}: WatchMatchesViewProps) {
  const [showUnreadOnly, setShowUnreadOnly] = useState(false);

  const visibleMatches = showUnreadOnly
    ? matches.filter((match) => !match.isSeen)
    : matches;

  return (
    <section className="watch-matches-view" aria-label="Nye fund">
      <div className="watch-section-header">
        <div>
          <h2 className="section-heading">Nye fund</h2>
          <p className="watch-section-subtitle">
            {unreadCount > 0
              ? `${unreadCount} ${unreadCount === 1 ? "ulæst fund" : "ulæste fund"} fra dine overvågninger`
              : matches.length > 0
                ? "Alle fund er markeret som set"
                : "Ingen fund endnu – opret overvågninger nedenfor og opdater tilbuddene"}
          </p>
        </div>

        <div className="watch-feed-actions">
          <div className="window-toggle" role="group" aria-label="Filtrér fund">
            <button
              type="button"
              className={`window-button ${!showUnreadOnly ? "is-active" : ""}`}
              onClick={() => setShowUnreadOnly(false)}
            >
              Alle ({matches.length})
            </button>
            <button
              type="button"
              className={`window-button ${showUnreadOnly ? "is-active" : ""}`}
              onClick={() => setShowUnreadOnly(true)}
            >
              Kun ulæste ({unreadCount})
            </button>
          </div>

          <button
            type="button"
            className="secondary-button"
            onClick={onMarkAllSeen}
            disabled={isBusy || unreadCount === 0}
          >
            Markér alle som set
          </button>
        </div>
      </div>

      {visibleMatches.length === 0 ? (
        <div className="empty-state">
          {showUnreadOnly
            ? "Ingen ulæste fund lige nu."
            : "Ingen nye fund matcher dine overvågninger endnu."}
        </div>
      ) : (
        <ul className="watch-matches-list">
          {visibleMatches.map((match) => {
            const { offer } = match;
            const unitPriceLabel = formatUnitPrice(
              offer.unitPriceMin,
              offer.unitPriceMax,
              offer.standardUnit,
            );
            const listQuantity =
              shoppingListQuantitiesByOfferId.get(offer.id) ?? 0;
            const isConverting = convertingMatchId === match.id;

            return (
              <li
                key={match.id}
                className={`watch-match-card ${
                  match.isSeen ? "is-seen" : "is-unread"
                }`}
              >
                <div className="watch-match-main">
                  <div className="watch-match-top">
                    <span
                      className={`watch-seen-pill ${
                        match.isSeen ? "seen" : "unread"
                      }`}
                    >
                      {match.isSeen ? "Set" : "Ny"}
                    </span>
                    <span className="watch-match-rule-pill">
                      {match.watchName} · {formatConditionSummary(match)}
                    </span>
                    {offer.isUpcoming ? (
                      <span className="upcoming-pill">Kommende</span>
                    ) : null}
                  </div>

                  <div className="watch-match-offer-row">
                    <span
                      className="chain-badge"
                      style={{ backgroundColor: offer.chainColor }}
                    >
                      {offer.chainName}
                    </span>
                    <strong className="watch-match-title">{offer.title}</strong>
                  </div>

                  <div className="watch-match-meta">
                    <span className="watch-match-price">
                      {formatDanishPrice(offer.totalPrice)}
                    </span>
                    {unitPriceLabel ? (
                      <span className="unit-price-pill">{unitPriceLabel}</span>
                    ) : null}
                    {offer.packSizeDisplay ? (
                      <span className="pack-size">{offer.packSizeDisplay}</span>
                    ) : null}
                    {offer.minBuyQuantity > 1 ? (
                      <span className="multibuy-badge">
                        Min. {offer.minBuyQuantity} stk.
                      </span>
                    ) : null}
                    <span className="offer-validity">
                      {formatValidityWindow(offer.validFrom, offer.validTo)}
                    </span>
                  </div>
                </div>

                <div className="watch-match-actions">
                  <button
                    type="button"
                    className={`add-to-list-button ${
                      listQuantity > 0 ? "is-added" : ""
                    }`}
                    onClick={() => onAddMatchToShoppingList(match.id)}
                    disabled={isConverting || isBusy}
                  >
                    {isConverting
                      ? "Tilføjer..."
                      : listQuantity > 0
                        ? `På listen (${listQuantity}) · Tilføj til indkøbsliste`
                        : "Tilføj til indkøbsliste"}
                  </button>

                  {!match.isSeen ? (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => onMarkSeen(match.id)}
                      disabled={isBusy}
                    >
                      Markér som set
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
