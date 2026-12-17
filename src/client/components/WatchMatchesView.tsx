import { useState } from "react";
import type { WatchMatchDto } from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  formatValidityWindow,
  formatWatchCondition,
} from "../format.js";
import { MemberRequirementMarker } from "./MemberRequirementMarker.js";
import { OfferAddButton } from "./OfferAddButton.js";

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
      <div className="watch-matches-toolbar">
        <div
          className="window-toggle watch-filter-toggle"
          role="group"
          aria-label="Filtrér fund"
        >
          <button
            type="button"
            className={`window-button ${!showUnreadOnly ? "is-active" : ""}`}
            aria-pressed={!showUnreadOnly}
            onClick={() => setShowUnreadOnly(false)}
          >
            Alle ({matches.length})
          </button>
          <button
            type="button"
            className={`window-button ${showUnreadOnly ? "is-active" : ""}`}
            aria-pressed={showUnreadOnly}
            onClick={() => setShowUnreadOnly(true)}
          >
            Ulæste ({unreadCount})
          </button>
        </div>

        <button
          type="button"
          className="watch-mark-all-button"
          onClick={onMarkAllSeen}
          disabled={isBusy || unreadCount === 0}
        >
          Markér alle set
        </button>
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
                  <strong className="watch-match-title">{offer.title}</strong>

                  <div className="offer-card-meta">
                    <span className="offer-chain-meta">
                      <span
                        className="chain-dot"
                        style={{ backgroundColor: offer.chainColor }}
                        aria-hidden="true"
                      />
                      <span>{offer.chainName}</span>
                    </span>
                    {offer.packSizeDisplay ? (
                      <span className="pack-size">{offer.packSizeDisplay}</span>
                    ) : null}
                    {offer.minBuyQuantity > 1 ? (
                      <span className="multibuy-badge multibuy-badge-sm">
                        Min. {offer.minBuyQuantity} stk.
                      </span>
                    ) : null}
                    <MemberRequirementMarker requirement={offer.memberRequirement} />
                    {offer.isUpcoming ? (
                      <span className="upcoming-pill">Kommende</span>
                    ) : null}
                    <span className="offer-validity">
                      {formatValidityWindow(offer.validFrom, offer.validTo)}
                    </span>
                  </div>

                  <div className="offer-card-price-row">
                    <span className="offer-price">
                      {formatDanishPrice(offer.totalPrice)}
                    </span>
                    {unitPriceLabel ? (
                      <span className="unit-price-pill">{unitPriceLabel}</span>
                    ) : null}
                  </div>

                  <div className="watch-match-rule">
                    {!match.isSeen ? (
                      <span className="watch-unread-tag">Ny</span>
                    ) : null}
                    <span>
                      {match.watchName} ·{" "}
                      {match.watchItemTypeName !== null
                        ? `Vareart: ${match.watchItemTypeName} · `
                        : null}
                      {formatWatchCondition(
                        match.watchConditionType,
                        match.watchThresholdValue,
                        match.watchThresholdUnit,
                        "Alle tilbud",
                      )}
                    </span>
                  </div>
                </div>

                <div className="watch-match-actions">
                  {!match.isSeen ? (
                    <button
                      type="button"
                      className="watch-seen-button"
                      onClick={() => onMarkSeen(match.id)}
                      disabled={isBusy}
                    >
                      Set
                    </button>
                  ) : null}

                  <OfferAddButton
                    itemName={offer.title}
                    quantity={listQuantity}
                    disabled={isConverting || isBusy}
                    onClick={() => onAddMatchToShoppingList(match.id)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
