import { type FormEvent, useMemo, useState } from "react";
import { filterAndSortProductGroups } from "../../shared/offer-filtering.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import type {
  OfferDto,
  OfferProductDto,
  OfferWindow,
  ProductOfferGroupDto,
  ShoppingListEntryDto,
} from "../../shared/types.js";
import { formatDanishPrice, formatUnitPrice } from "../format.js";
import { useOffersQuery } from "../queries/use-offers-and-products-queries.js";
import { MemberRequirementMarker } from "./MemberRequirementMarker.js";
import { SheetModal } from "./SheetModal.js";

export interface ShoppingListEditSheetProps {
  entry: ShoppingListEntryDto;
  fetcher: typeof fetch;
  activeChainIds: string[] | null;
  includeNonFood: boolean;
  isBusy?: boolean;
  onSaveLabel: (id: number, label: string) => Promise<void>;
  onSelectOffer: (
    id: number,
    selectedOfferId: string,
    productId?: string | null,
  ) => Promise<void>;
  onClose: () => void;
}

interface PickerOption {
  key: string;
  offer: OfferDto;
  product: OfferProductDto | null;
  isAlternativeProduct: boolean;
}

const EMPTY_GROUPS: ProductOfferGroupDto[] = [];

function buildPickerOptions(groups: ProductOfferGroupDto[]): PickerOption[] {
  const seenOfferIds = new Set<string>();
  const options: PickerOption[] = [];

  for (const group of groups) {
    for (const offer of [group.bestOffer, ...group.alternativeOffers]) {
      if (seenOfferIds.has(offer.id)) {
        continue;
      }
      seenOfferIds.add(offer.id);

      if (offer.products.length > 1) {
        for (const product of offer.products) {
          options.push({
            key: `${offer.id}:${product.id}`,
            offer,
            product,
            isAlternativeProduct: true,
          });
        }
      } else {
        options.push({
          key: offer.id,
          offer,
          product: offer.products[0] ?? null,
          isAlternativeProduct: false,
        });
      }
    }
  }

  return options;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function ShoppingListEditSheet({
  entry,
  fetcher,
  activeChainIds,
  includeNonFood,
  isBusy = false,
  onSaveLabel,
  onSelectOffer,
  onClose,
}: ShoppingListEditSheetProps) {
  const isFreeText = entry.kind === "free_text";
  const [labelDraft, setLabelDraft] = useState(entry.label);
  const [searchQuery, setSearchQuery] = useState(
    isFreeText ? entry.label : (entry.productName ?? entry.label),
  );
  const [offerWindow, setOfferWindow] = useState<Exclude<OfferWindow, "all">>(
    "current",
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);

  const offersQuery = useOffersQuery(
    fetcher,
    {
      window: offerWindow,
      chainIds: activeChainIds,
      includeNonFood,
    },
    true,
  );

  const rawGroups = offersQuery.data ?? EMPTY_GROUPS;
  const filteredGroups = useMemo(
    () =>
      filterAndSortProductGroups(rawGroups, {
        q: searchQuery,
        sort: "relevance",
      }),
    [rawGroups, searchQuery],
  );
  const pickerOptions = useMemo(
    () => buildPickerOptions(filteredGroups),
    [filteredGroups],
  );

  const disabled = isBusy || isSubmitting;
  const trimmedLabel = labelDraft.trim();
  const canSaveLabel =
    isFreeText && trimmedLabel.length > 0 && trimmedLabel !== entry.label;

  const handleSaveLabel = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSaveLabel || disabled) {
      return;
    }
    setSheetError(null);
    setIsSubmitting(true);
    try {
      await onSaveLabel(entry.id, trimmedLabel);
      onClose();
    } catch (error) {
      setSheetError(
        extractErrorMessage(error, "Kunne ikke opdatere varenavn."),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePickOption = async (option: PickerOption) => {
    if (disabled) {
      return;
    }
    setSheetError(null);
    setIsSubmitting(true);
    try {
      await onSelectOffer(entry.id, option.offer.id, option.product?.id);
      onClose();
    } catch (error) {
      setSheetError(extractErrorMessage(error, "Kunne ikke opdatere tilbud."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const subtitle = entry.selectedOffer ? (
    <span>
      {entry.selectedOffer.chainName} ·{" "}
      {formatDanishPrice(entry.selectedOffer.totalPrice)}
      {entry.selectedOffer.isExpired ? " · Udløbet" : ""}
    </span>
  ) : entry.quantity > 1 ? (
    <span>{entry.quantity} stk.</span>
  ) : undefined;

  return (
    <SheetModal
      title={isFreeText ? "Redigér vare" : "Skift tilbud"}
      subtitle={subtitle}
      className="shopping-list-edit-sheet"
      onClose={onClose}
    >
      {sheetError ? (
        <div role="alert" className="alert-banner alert-banner--compact">
          <span className="alert-banner-message">{sheetError}</span>
        </div>
      ) : null}

      {isFreeText ? (
        <form
          className="edit-sheet-label-form"
          onSubmit={(event) => void handleSaveLabel(event)}
        >
          <label htmlFor="edit-entry-label-input" className="edit-sheet-label">
            Varenavn
          </label>
          <div className="edit-sheet-label-row">
            <input
              id="edit-entry-label-input"
              type="text"
              className="search-input edit-sheet-input"
              value={labelDraft}
              onChange={(event) => setLabelDraft(event.target.value)}
              disabled={disabled}
            />
            <button
              type="submit"
              className="refresh-button edit-sheet-save-button"
              disabled={disabled || !canSaveLabel}
            >
              Gem navn
            </button>
          </div>
        </form>
      ) : null}

      <div className="edit-sheet-picker">
        <div className="edit-sheet-picker-header">
          <h3 className="edit-sheet-section-heading">
            {isFreeText ? "Kobl til tilbud" : "Vælg nyt tilbud"}
          </h3>
          <div
            className="window-toggle"
            role="group"
            aria-label="Tilbudsperiode"
          >
            <button
              type="button"
              className={`window-button ${
                offerWindow === "current" ? "is-active" : ""
              }`}
              aria-pressed={offerWindow === "current"}
              onClick={() => setOfferWindow("current")}
            >
              Denne uge
            </button>
            <button
              type="button"
              className={`window-button ${
                offerWindow === "upcoming" ? "is-active" : ""
              }`}
              aria-pressed={offerWindow === "upcoming"}
              onClick={() => setOfferWindow("upcoming")}
            >
              Næste uge
            </button>
          </div>
        </div>

        <label htmlFor="edit-sheet-offer-search" className="sr-only">
          Søg i tilbud
        </label>
        <input
          id="edit-sheet-offer-search"
          type="search"
          className="search-input edit-sheet-input"
          placeholder="Søg i tilbud..."
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />

        {offersQuery.isPending ? (
          <div className="edit-sheet-status" role="status">
            Henter tilbud...
          </div>
        ) : offersQuery.isError ? (
          <div role="alert" className="alert-banner alert-banner--compact">
            <span className="alert-banner-message">
              {extractErrorMessage(
                offersQuery.error,
                "Kunne ikke hente tilbud.",
              )}
            </span>
          </div>
        ) : pickerOptions.length === 0 ? (
          <div className="edit-sheet-status">
            Ingen tilbud matcher søgningen.
          </div>
        ) : (
          <ul className="edit-sheet-offer-list">
            {pickerOptions.map((option) => {
              const { offer, product, isAlternativeProduct } = option;
              const pricing = productUnitPrice(offer, product);
              const formattedUnitPrice = formatUnitPrice(
                pricing.unitPriceMin,
                pricing.unitPriceMax,
                offer.standardUnit,
              );
              const isCurrentSelection =
                entry.kind === "offer" &&
                entry.selectedOfferId === offer.id &&
                (entry.productId ?? null) === (product?.id ?? null);
              const primaryLabel = isAlternativeProduct
                ? (product?.name ?? offer.title)
                : offer.title;

              return (
                <li key={option.key}>
                  <button
                    type="button"
                    className={`edit-sheet-offer-option ${
                      isCurrentSelection ? "is-selected" : ""
                    }`}
                    disabled={disabled || isCurrentSelection}
                    aria-current={isCurrentSelection ? "true" : undefined}
                    onClick={() => void handlePickOption(option)}
                  >
                    <div className="edit-sheet-offer-main">
                      <span className="edit-sheet-offer-title">
                        {primaryLabel}
                      </span>
                      {isAlternativeProduct && offer.title !== primaryLabel ? (
                        <span className="edit-sheet-offer-context">
                          {offer.title}
                        </span>
                      ) : null}
                      <div className="edit-sheet-offer-meta">
                        <span className="shopping-list-chain-meta">
                          <span
                            className="chain-dot"
                            style={{ backgroundColor: offer.chainColor }}
                            aria-hidden="true"
                          />
                          <span>{offer.chainName}</span>
                        </span>
                        {formattedUnitPrice ? (
                          <span className="unit-price-pill">
                            {formattedUnitPrice}
                          </span>
                        ) : null}
                        {pricing.packSizeDisplay ? (
                          <span className="pack-size">
                            {pricing.packSizeDisplay}
                          </span>
                        ) : null}
                        <MemberRequirementMarker
                          requirement={offer.memberRequirement}
                        />
                        {offer.minBuyQuantity > 1 ? (
                          <span className="multibuy-badge multibuy-badge-sm">
                            Min. {offer.minBuyQuantity} stk.
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="edit-sheet-offer-price-col">
                      <span className="shopping-list-price">
                        {formatDanishPrice(offer.totalPrice)}
                      </span>
                      {isCurrentSelection ? (
                        <span className="edit-sheet-selected-tag">Valgt</span>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </SheetModal>
  );
}
