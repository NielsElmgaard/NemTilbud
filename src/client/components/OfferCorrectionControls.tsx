import { useState } from "react";
import type { CategoryDto, ProductOfferGroupDto } from "../../shared/types.js";

export interface TargetProductOption {
  productId: string;
  productName: string;
  categoryName: string;
}

export interface OfferCorrectionControlsProps {
  group: ProductOfferGroupDto;
  categories: readonly CategoryDto[];
  availableTargetProducts: readonly TargetProductOption[];
  mergeSourceProduct: { productId: string; productName: string } | null;
  isSubmitting: boolean;
  onStartMerge: (source: { productId: string; productName: string }) => void;
  onConfirmMerge: (targetProductId: string) => Promise<void>;
  onCancelMerge: () => void;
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
  onOpenCorrectionControls?: () => void;
}

export function OfferCorrectionControls({
  group,
  categories,
  availableTargetProducts,
  mergeSourceProduct,
  isSubmitting,
  onStartMerge,
  onConfirmMerge,
  onCancelMerge,
  onReassignCategory,
  onReassignOfferCategory,
  onReassignOfferToProduct,
  onOpenCorrectionControls,
}: OfferCorrectionControlsProps) {
  const hasCanonicalProduct =
    Boolean(group.productId) && !group.productId.startsWith("offer:");
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [categoryScope, setCategoryScope] = useState<"product" | "offer">(
    hasCanonicalProduct ? "product" : "offer",
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState(
    group.categoryId,
  );
  const [selectedOfferId, setSelectedOfferId] = useState(group.bestOffer.id);
  const [selectedTargetProductId, setSelectedTargetProductId] = useState("");

  const otherProducts = availableTargetProducts.filter(
    (p) => p.productId !== group.productId,
  );
  const effectiveTargetProductId = otherProducts.some(
    (p) => p.productId === selectedTargetProductId,
  )
    ? selectedTargetProductId
    : (otherProducts[0]?.productId ?? "");
  const allOffersInGroup = [group.bestOffer, ...group.alternativeOffers];
  const selectedOffer =
    allOffersInGroup.find((o) => o.id === selectedOfferId) ?? group.bestOffer;
  const effectiveCategoryScope: "product" | "offer" = hasCanonicalProduct
    ? categoryScope
    : "offer";
  const currentScopeCategoryId =
    effectiveCategoryScope === "offer"
      ? (selectedOffer.categoryId ?? group.categoryId)
      : group.categoryId;

  const isMergeSource = mergeSourceProduct?.productId === group.productId;
  const isMergeCandidate =
    hasCanonicalProduct &&
    mergeSourceProduct !== null &&
    mergeSourceProduct.productId !== group.productId;

  const handleToggleEditor = () => {
    setIsEditorOpen((prev) => {
      const next = !prev;
      if (next) {
        onOpenCorrectionControls?.();
        const nextScope = hasCanonicalProduct ? "product" : "offer";
        setCategoryScope(nextScope);
        setSelectedOfferId(group.bestOffer.id);
        setSelectedCategoryId(
          nextScope === "offer"
            ? (group.bestOffer.categoryId ?? group.categoryId)
            : group.categoryId,
        );
        setSelectedTargetProductId(otherProducts[0]?.productId ?? "");
      }
      return next;
    });
  };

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
    setIsEditorOpen(false);
  };

  const handleReassignOffer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedOfferId || !effectiveTargetProductId) {
      return;
    }
    await onReassignOfferToProduct(selectedOfferId, effectiveTargetProductId);
    setIsEditorOpen(false);
  };

  return (
    <div className="correction-controls">
      {isMergeSource ? (
        <div className="correction-actions">
          <span className="merge-source-pill">Valgt til sammensmeltning</span>
          <button
            type="button"
            className="correction-button"
            onClick={onCancelMerge}
            disabled={isSubmitting}
          >
            Annuller
          </button>
        </div>
      ) : isMergeCandidate ? (
        <div className="correction-actions">
          <button
            type="button"
            className="merge-target-button"
            onClick={() => void onConfirmMerge(group.productId)}
            disabled={isSubmitting}
          >
            Sammensmelt her
          </button>
        </div>
      ) : (
        <div className="correction-actions">
          {hasCanonicalProduct && otherProducts.length > 0 ? (
            <button
              type="button"
              className="correction-button"
              onClick={() =>
                onStartMerge({
                  productId: group.productId,
                  productName: group.productName,
                })
              }
              disabled={isSubmitting}
            >
              Sammensmelt
            </button>
          ) : null}
          {(categories.length > 0 && (hasCanonicalProduct || Boolean(onReassignOfferCategory))) || otherProducts.length > 0 ? (
            <button
              type="button"
              className="correction-button"
              aria-expanded={isEditorOpen}
              onClick={handleToggleEditor}
              disabled={isSubmitting}
            >
              {isEditorOpen ? "Luk ret match" : "Ret match"}
            </button>
          ) : null}
        </div>
      )}

      {isEditorOpen && !mergeSourceProduct ? (
        <div className="correction-editor">
          {categories.length > 0 && (hasCanonicalProduct || Boolean(onReassignOfferCategory)) ? (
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
                  onChange={(event) =>
                    setSelectedCategoryId(event.target.value)
                  }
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
      ) : null}
    </div>
  );
}
