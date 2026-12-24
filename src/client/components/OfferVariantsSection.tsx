import { useMemo } from "react";
import type { OfferVariantDto, VariantUnit } from "../../shared/types.js";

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

function deduplicateVariants(
  variants: readonly OfferVariantDto[],
): OfferVariantDto[] {
  const seen = new Set<string>();
  const unique: OfferVariantDto[] = [];
  for (const variant of variants) {
    const key = `${variant.name.trim().toLocaleLowerCase("da-DK")}|${variant.size ?? ""}|${variant.unit ?? ""}|${variant.imageUrl ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(variant);
    }
  }
  return unique;
}

/**
 * Compact, view-only list of an Offer's stored Variants (ADR-0012).
 * Shown directly below the primary Offer summary/action box when at least
 * two unique Variants exist.
 */
export function OfferVariantsSection({
  variants,
}: {
  variants?: readonly OfferVariantDto[];
}) {
  const displayVariants = useMemo(
    () => (variants && variants.length > 0 ? deduplicateVariants(variants) : []),
    [variants],
  );

  if (displayVariants.length < 2) {
    return null;
  }

  return (
    <section className="detail-sheet-variants">
      <h3 className="detail-sheet-section-title detail-variants-title">
        Varianter ({displayVariants.length})
      </h3>
      <ul className="detail-variants-text-list">
        {displayVariants.map((variant, index) => {
          const formattedSize = formatVariantSize(variant.size, variant.unit);
          return (
            <li
              key={`${variant.name}-${variant.size ?? ""}-${variant.unit ?? ""}-${variant.imageUrl ?? ""}-${index}`}
              className="detail-variants-text-chip"
            >
              <span>{formatVariantName(variant.name)}</span>
              {formattedSize ? (
                <span className="detail-variant-size">{formattedSize}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
