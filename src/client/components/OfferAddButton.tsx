import type { MouseEvent } from "react";

export interface OfferAddButtonProps {
  itemName: string;
  quantity: number;
  disabled?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Shared 44x44 px "+" / "✓ N" Shopping List action button used on Offer cards and Watch Match cards.
 */
export function OfferAddButton({
  itemName,
  quantity,
  disabled = false,
  onClick,
}: OfferAddButtonProps) {
  const ariaLabel =
    quantity > 0
      ? `På indkøbslisten (${quantity}) · tilføj ${itemName} til indkøbsliste`
      : `Tilføj ${itemName} til indkøbsliste`;

  return (
    <button
      type="button"
      className={`offer-add-button${quantity > 0 ? " is-on-list" : ""}`}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {quantity > 0 ? (
        <span className="offer-add-count">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{quantity}</span>
        </span>
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      )}
    </button>
  );
}
