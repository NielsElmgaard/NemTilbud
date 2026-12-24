import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OfferVariantDto, VariantUnit } from "../../shared/types.js";
import { normalizeVariantNameKey } from "../../shared/variant-utils.js";

const UNIT_SYMBOLS: Record<VariantUnit, string> = {
  gram: "g",
  kilogram: "kg",
  milliliter: "ml",
  centiliter: "cl",
  liter: "l",
  piece: "stk.",
};

const sizeFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 2,
});

function formatVariantName(raw: string): string {
  const trimmed = raw.trim();
  if (!/\p{L}/u.test(trimmed) || trimmed !== trimmed.toLocaleUpperCase("da-DK")) {
    return trimmed;
  }
  const lower = trimmed.toLocaleLowerCase("da-DK");
  return lower.charAt(0).toLocaleUpperCase("da-DK") + lower.slice(1);
}

function formatVariantSize(
  size: number | null,
  unit: VariantUnit | null,
): string | null {
  if (size === null || unit === null) {
    return null;
  }
  return `${sizeFormatter.format(size)} ${UNIT_SYMBOLS[unit]}`;
}

interface DisplayVariantItem {
  key: string;
  variant: OfferVariantDto;
}

function prepareDisplayVariants(
  variants: readonly OfferVariantDto[],
): DisplayVariantItem[] {
  const seen = new Set<string>();
  const unique: DisplayVariantItem[] = [];
  for (const variant of variants) {
    const normalizedImageUrl = variant.imageUrl?.trim() || null;
    const dedupKey = JSON.stringify([
      normalizeVariantNameKey(variant.name),
      variant.size,
      variant.unit,
      normalizedImageUrl,
    ]);
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      unique.push({
        key: dedupKey,
        variant:
          normalizedImageUrl === variant.imageUrl
            ? variant
            : { ...variant, imageUrl: normalizedImageUrl },
      });
    }
  }
  const withImage = unique.filter((item) => Boolean(item.variant.imageUrl));
  const withoutImage = unique.filter((item) => !item.variant.imageUrl);
  return [...withImage, ...withoutImage];
}

function VariantImagePlaceholder() {
  return (
    <div className="detail-variant-placeholder" aria-hidden="true">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="9" cy="9" r="1.5" />
        <path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L6 19" />
      </svg>
    </div>
  );
}

/**
 * View-only display of an Offer's stored Variants (ADR-0012).
 * Shown directly below the primary Offer summary/action box when at least
 * two unique Variants exist: as a single-row horizontal scroll strip when at
 * least one Variant has a loadable image, or as a compact wrapping text list
 * otherwise.
 */
export function OfferVariantsSection({
  variants,
}: {
  variants?: readonly OfferVariantDto[];
}) {
  const displayVariants = useMemo(
    () => (variants && variants.length > 0 ? prepareDisplayVariants(variants) : []),
    [variants],
  );
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const hasLoadableImage = displayVariants.some(
    (item) => Boolean(item.variant.imageUrl) && !failedKeys.has(item.key),
  );

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasLoadableImage, displayVariants.length, updateScrollState]);

  if (displayVariants.length < 2) {
    return null;
  }

  const scrollByCards = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const amount = Math.max(220, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * amount, behavior: "smooth" });
  };

  return (
    <section
      className="detail-sheet-variants"
      aria-label={`Varianter (${displayVariants.length})`}
    >
      <div className="detail-variants-header">
        <h3 className="detail-sheet-section-title detail-variants-title">
          Varianter ({displayVariants.length})
        </h3>
        {hasLoadableImage && (canScrollLeft || canScrollRight) ? (
          <div className="detail-variants-desktop-arrows">
            <button
              type="button"
              className="detail-variants-arrow-btn"
              aria-label="Forrige varianter"
              disabled={!canScrollLeft}
              onClick={() => scrollByCards(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              className="detail-variants-arrow-btn"
              aria-label="Næste varianter"
              disabled={!canScrollRight}
              onClick={() => scrollByCards(1)}
            >
              ›
            </button>
          </div>
        ) : null}
      </div>

      {hasLoadableImage ? (
        <div
          ref={scrollerRef}
          className="detail-variants-strip"
          onScroll={updateScrollState}
        >
          {displayVariants.map(({ key, variant }) => {
            const formattedName = formatVariantName(variant.name);
            const formattedSize = formatVariantSize(variant.size, variant.unit);
            const showImage =
              Boolean(variant.imageUrl) && !failedKeys.has(key);
            return (
              <article key={key} className="detail-variant-card">
                <div className="detail-variant-thumb">
                  {showImage ? (
                    <img
                      src={variant.imageUrl!}
                      alt={formattedName}
                      loading="lazy"
                      onError={() =>
                        setFailedKeys((prev) => new Set([...prev, key]))
                      }
                    />
                  ) : (
                    <VariantImagePlaceholder />
                  )}
                </div>
                <div className="detail-variant-body">
                  <p className="detail-variant-name">{formattedName}</p>
                  {formattedSize ? (
                    <span className="detail-variant-size">{formattedSize}</span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <ul className="detail-variants-text-list">
          {displayVariants.map(({ key, variant }) => {
            const formattedSize = formatVariantSize(variant.size, variant.unit);
            return (
              <li key={key} className="detail-variants-text-chip">
                <span>{formatVariantName(variant.name)}</span>
                {formattedSize ? (
                  <span className="detail-variant-size">{formattedSize}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
