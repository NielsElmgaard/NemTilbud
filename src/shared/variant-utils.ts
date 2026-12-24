import {
  VARIANT_UNITS,
  type OfferVariantDto,
  type VariantUnit,
} from "./types.js";

/** Type guard for supported Variant size units (ADR-0012). */
export function isVariantUnit(value: unknown): value is VariantUnit {
  return (VARIANT_UNITS as readonly unknown[]).includes(value);
}

/** Trims and accepts only valid `https:` URLs; otherwise returns `null`. */
export function normalizeVariantImageUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

/** Pairs a finite positive `size` with a valid `VariantUnit`, else both `null`. */
export function normalizeVariantSizeAndUnit(
  size: unknown,
  unit: unknown,
): { size: number | null; unit: VariantUnit | null } {
  return typeof size === "number" &&
    Number.isFinite(size) &&
    size > 0 &&
    isVariantUnit(unit)
    ? { size, unit }
    : { size: null, unit: null };
}

/** Normalizes a Variant name for case- and whitespace-insensitive comparison. */
export function normalizeVariantNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("da-DK");
}

/** Collision-free identity key for matching the same Variant across reads. */
export function variantIdentityKey(variant: {
  name: string;
  size: number | null;
  unit: VariantUnit | null;
}): string {
  return JSON.stringify([
    normalizeVariantNameKey(variant.name),
    variant.size,
    variant.unit,
  ]);
}

/** Validates and normalizes a single Variant object; returns `null` if invalid. */
export function parseOfferVariant(value: unknown): OfferVariantDto | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.trim().length === 0) {
    return null;
  }
  const { size, unit } = normalizeVariantSizeAndUnit(record.size, record.unit);
  return {
    name: record.name,
    size,
    unit,
    imageUrl: normalizeVariantImageUrl(record.imageUrl),
  };
}

/** Parses and normalizes stored `offers.variants_json`, returning `[]` on missing/invalid data. */
export function parseStoredVariantDtos(stored: string | null): OfferVariantDto[] {
  if (!stored) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const result: OfferVariantDto[] = [];
  for (const item of parsed) {
    const variant = parseOfferVariant(item);
    if (variant !== null) {
      result.push(variant);
    }
  }
  return result;
}
