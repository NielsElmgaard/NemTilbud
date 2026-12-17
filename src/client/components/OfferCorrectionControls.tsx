import { useMemo, useState } from "react";
import { isProductGroupKey } from "../../shared/offer-filtering.js";
import type { CategoryDto, ProductOfferGroupDto } from "../../shared/types.js";

export interface TargetProductOption {
  productId: string;
  productName: string;
  categoryName: string;
}

export interface OfferCorrectionControlsProps {
  group: ProductOfferGroupDto;
  initialOfferId?: string;
  categories: readonly CategoryDto[];
  availableTargetProducts: readonly TargetProductOption[];
  isSubmitting: boolean;
  onReassignCategory: (
    productId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferCategory?: (
    offerId: string,
    targetCategoryId: string,
  ) => Promise<void>;
  onReassignOfferToProduct: (
    offerId: string,
    targetProductId: string,
  ) => Promise<void>;
  onClose: () => void;
}

/** Lazily mounted Alias Rule correction form inside ProductDetailSheet. */
export function OfferCorrectionControls({
  group,
  initialOfferId,
  categories,
  availableTargetProducts,
  isSubmitting,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onClose,
}: OfferCorrectionControlsProps) {
  const hasCanonicalProduct =
    isProductGroupKey(group.productId);

  const otherProducts = useMemo(
    () =>
      availableTargetProducts.filter((p) => p.productId !== group.productId),
    [availableTargetProducts, group.productId],
  );

  const allOffersInGroup = useMemo(
    () => [group.bestOffer, ...group.alternativeOffers],
    [group.bestOffer, group.alternativeOffers],
  );

  const resolvedInitialOffer =
    allOffersInGroup.find((o) => o.id === initialOfferId) ?? group.bestOffer;

  const [categoryScope, setCategoryScope] = useState<"product" | "offer">(
    hasCanonicalProduct ? "product" : "offer",
  );
  const [selectedOfferId, setSelectedOfferId] = useState(
    resolvedInitialOffer.id,
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState(() =>
    hasCanonicalProduct
      ? group.categoryId
      : (resolvedInitialOffer.categoryId ?? group.categoryId),
  );
  const [selectedTargetProductId, setSelectedTargetProductId] = useState(
    () => otherProducts[0]?.productId ?? "",
  );

  const selectedOffer =
    allOffersInGroup.find((o) => o.id === selectedOfferId) ?? group.bestOffer;
  const effectiveCategoryScope: "product" | "offer" = hasCanonicalProduct
    ? categoryScope
    : "offer";
  const currentScopeCategoryId =
    effectiveCategoryScope === "offer"
      ? (selectedOffer.categoryId ?? group.categoryId)
      : group.categoryId;

  const effectiveTargetProductId = otherProducts.some(
    (p) => p.productId === selectedTargetProductId,
  )
    ? selectedTargetProductId
    : (otherProducts[0]?.productId ?? "");

  const handleSaveCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedCategoryId || selectedCategoryId === currentScopeCategoryId) {
      return;
    }
    if (effectiveCategoryScope === "offer" && onReassignOfferCategory) {
      await onReassignOfferCategory(selectedOffer.id, selectedCategoryId);
    } else if (hasCanonicalProduct) {
      await onReassignCategory(group.productId, selectedCategoryId);
    } else {
      return;
    }
    onClose();
  };

  const handleReassignOffer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedOfferId || !effectiveTargetProductId) {
      return;
    }
    await onReassignOfferToProduct(selectedOfferId, effectiveTargetProductId);
    onClose();
  };

  return (
    <div className="correction-editor">
      {categories.length > 0 &&
      (hasCanonicalProduct || Boolean(onReassignOfferCategory)) ? (
        <form
          className="correction-form"
          onSubmit={(event) => void handleSaveCategory(event)}
        >
          {onReassignOfferCategory && hasCanonicalProduct ? (
            <label className="correction-label">
              <span>Gælder for</span>
              <select
                className="correction-select"
                aria-label="Gælder for"
                value={effectiveCategoryScope}
                onChange={(event) => {
                  const nextScope =
                    event.target.value === "offer" ? "offer" : "product";
                  setCategoryScope(nextScope);
                  setSelectedCategoryId(
                    nextScope === "offer"
                      ? (selectedOffer.categoryId ?? group.categoryId)
                      : group.categoryId,
                  );
                }}
                disabled={isSubmitting}
              >
                <option value="product">Hele produktet</option>
                <option value="offer">Kun dette tilbud</option>
              </select>
            </label>
          ) : null}
          {effectiveCategoryScope === "offer" && allOffersInGroup.length > 1 ? (
            <label className="correction-label">
              <span>Vælg tilbud</span>
              <select
                className="correction-select"
                aria-label="Vælg tilbud"
                value={selectedOfferId}
                onChange={(event) => {
                  const nextOfferId = event.target.value;
                  setSelectedOfferId(nextOfferId);
                  const matchedOffer = allOffersInGroup.find(
                    (o) => o.id === nextOfferId,
                  );
                  setSelectedCategoryId(
                    matchedOffer?.categoryId ?? group.categoryId,
                  );
                }}
                disabled={isSubmitting}
              >
                {allOffersInGroup.map((offer) => (
                  <option key={offer.id} value={offer.id}>
                    {offer.chainName}: {offer.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="correction-label">
            <span>Ny kategori</span>
            <select
              className="correction-select"
              aria-label="Ny kategori"
              value={selectedCategoryId}
              onChange={(event) => setSelectedCategoryId(event.target.value)}
              disabled={isSubmitting}
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="correction-submit"
            disabled={
              isSubmitting ||
              !selectedCategoryId ||
              selectedCategoryId === currentScopeCategoryId
            }
          >
            Gem kategori
          </button>
        </form>
      ) : null}

      {otherProducts.length > 0 ? (
        <form
          className="correction-form"
          onSubmit={(event) => void handleReassignOffer(event)}
        >
          {allOffersInGroup.length > 1 ? (
            <label className="correction-label">
              <span>Tilbud der flyttes</span>
              <select
                className="correction-select"
                aria-label="Tilbud der flyttes"
                value={selectedOfferId}
                onChange={(event) => setSelectedOfferId(event.target.value)}
                disabled={isSubmitting}
              >
                {allOffersInGroup.map((offer) => (
                  <option key={offer.id} value={offer.id}>
                    {offer.chainName}: {offer.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="correction-label">
            <span>Flyt tilbud til produkt</span>
            <select
              className="correction-select"
              aria-label="Flyt tilbud til produkt"
              value={effectiveTargetProductId}
              onChange={(event) =>
                setSelectedTargetProductId(event.target.value)
              }
              disabled={isSubmitting}
            >
              {otherProducts.map((prod) => (
                <option key={prod.productId} value={prod.productId}>
                  {prod.productName} ({prod.categoryName})
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="correction-submit"
            disabled={isSubmitting || !effectiveTargetProductId}
          >
            Flyt tilbud
          </button>
        </form>
      ) : null}
    </div>
  );
}
