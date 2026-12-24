import type { VariantUnit } from "../../shared/types.js";

export { VARIANT_UNITS, type VariantUnit } from "../../shared/types.js";

/**
 * A variant (ADR-0012): a product in the source's catalogue that an Offer
 * covers. It is neither an alternative of an Alternative Offer nor a Product.
 * `size` and `unit` are both set or both null.
 */
export interface OfferVariant {
  name: string;
  size: number | null;
  unit: VariantUnit | null;
  /** Optional HTTPS product image URL; omitted in rows stored before #186. */
  imageUrl?: string | null;
}

/**
 * What the source says about one Offer. `read` without variants means the
 * Offer has none; `unavailable` means nobody knows, and `cause` says why, in
 * text that is safe to log.
 */
export type OfferVariantsAnswer =
  | { status: "read"; variants: OfferVariant[] }
  | { status: "unavailable"; cause: string };

/**
 * Optional enrichment beside `CircularDataSource` (ADR-0012): which variants
 * each Offer covers. Ids are the Offers' `externalId`s.
 */
export interface OfferVariantSource {
  fetchVariants(
    offerExternalIds: readonly string[],
  ): Promise<ReadonlyMap<string, OfferVariantsAnswer>>;
}

/** How a sync is given its optional source. */
export interface VariantSourceOptions {
  /** Without it a sync stores no variants. */
  variantSource?: OfferVariantSource;
  /** Why there is no source, for the operator's log. */
  noVariantSourceReason?: string;
}
