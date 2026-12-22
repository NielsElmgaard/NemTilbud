/** The size units a variant can have; a variant in any other unit has no size. */
export const VARIANT_UNITS = [
  "gram",
  "kilogram",
  "milliliter",
  "centiliter",
  "liter",
  "piece",
] as const;

export type VariantUnit = (typeof VARIANT_UNITS)[number];

/**
 * A variant (ADR-0012): a product in the source's catalogue that an Offer
 * covers. It is neither an alternative of an Alternative Offer nor a Product.
 * `size` and `unit` are both set or both null.
 */
export interface OfferVariant {
  name: string;
  size: number | null;
  unit: VariantUnit | null;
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
