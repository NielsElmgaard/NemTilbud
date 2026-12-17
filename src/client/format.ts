import type {
  MemberRequirementDto,
  OfferDto,
  StandardUnit,
  WatchConditionType,
} from "../shared/types.js";

const DANISH_TIME_ZONE = "Europe/Copenhagen";

export function formatDanishPrice(price: number): string {
  const isWhole = Math.abs(price - Math.round(price)) < 0.0001;
  const formatted = price.toLocaleString("da-DK", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${formatted} kr.`;
}

/**
 * Short Member Requirement label for compact rows, e.g. `Lidl Plus`, or
 * `Lidl Plus · min. 200 kr.` when a minimum basket spend applies.
 */
export function formatMemberRequirement(requirement: MemberRequirementDto): string {
  if (requirement.minBasketSpend != null) {
    return `${requirement.label} · min. ${formatDanishPrice(requirement.minBasketSpend)}`;
  }
  return requirement.label;
}

/**
 * Discreet detail-sheet note for a Member Requirement whose lower member
 * price could not be parsed safely; null otherwise (never shown on cards).
 */
export function formatMemberPriceUnparsedNote(offer: {
  memberRequirement?: MemberRequirementDto | null;
}): string | null {
  const requirement = offer.memberRequirement;
  if (!requirement?.memberPriceUnparsed) {
    return null;
  }
  return `Medlemsprisen kunne ikke aflæses automatisk. Tjek tilbudsteksten for prisen med ${requirement.label}.`;
}

/**
 * Detail-sheet line contrasting member and non-member prices for a
 * dual-priced Offer (`6 kr. med Lidl Plus · 8 kr. uden`), or naming the
 * requirement for an app-only Offer (`Kræver Netto+`).
 */
export function formatMemberPricingDetail(offer: {
  totalPrice: number;
  nonMemberPrice?: number | null;
  memberRequirement?: MemberRequirementDto | null;
}): string | null {
  const requirement = offer.memberRequirement;
  if (!requirement) {
    return null;
  }
  const label = formatMemberRequirement(requirement);
  if (offer.nonMemberPrice != null) {
    return `${formatDanishPrice(offer.totalPrice)} med ${label} · ${formatDanishPrice(offer.nonMemberPrice)} uden`;
  }
  return `Kræver ${label}`;
}

function formatDanishDecimal(value: number): string {
  return value.toLocaleString("da-DK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatUnitPrice(
  unitPriceMin: number | null | undefined,
  unitPriceMax: number | null | undefined,
  standardUnit: StandardUnit | null | undefined,
): string | null {
  if (unitPriceMin == null || standardUnit == null) {
    return null;
  }
  const unitLabel = `kr/${standardUnit}`;
  if (
    unitPriceMax != null &&
    Math.abs(unitPriceMax - unitPriceMin) >= 0.01
  ) {
    return `${formatDanishDecimal(unitPriceMin)}–${formatDanishDecimal(unitPriceMax)} ${unitLabel}`;
  }
  return `${formatDanishDecimal(unitPriceMin)} ${unitLabel}`;
}

export function formatDanishDate(iso: string): string {
  const date = new Date(iso);
  const fmt = new Intl.DateTimeFormat("da-DK", {
    day: "numeric",
    month: "short",
    timeZone: DANISH_TIME_ZONE,
  });
  return fmt.format(date);
}

export function formatValidityWindow(validFrom: string, validTo: string): string {
  return `${formatDanishDate(validFrom)} – ${formatDanishDate(validTo)}`;
}

export function formatSyncTimestamp(iso: string | null): string {
  if (!iso) {
    return "Aldrig opdateret";
  }
  const date = new Date(iso);
  const fmt = new Intl.DateTimeFormat("da-DK", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DANISH_TIME_ZONE,
  });
  return fmt.format(date);
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  const fmt = new Intl.DateTimeFormat("da-DK", {
    day: "numeric",
    month: "short",
    year: "2-digit",
    timeZone: DANISH_TIME_ZONE,
  });
  return fmt.format(date);
}

export function formatSignedPercent(deltaPercent: number): string {
  const abs = Math.abs(deltaPercent);
  const isWhole = Math.abs(abs - Math.round(abs)) < 0.05;
  const formatted = abs.toLocaleString("da-DK", {
    minimumFractionDigits: isWhole ? 0 : 1,
    maximumFractionDigits: 1,
  });
  if (deltaPercent > 0) {
    return `+${formatted}%`;
  }
  if (deltaPercent < 0) {
    return `-${formatted}%`;
  }
  return "0%";
}

export function formatWatchCondition(
  conditionType: WatchConditionType,
  thresholdValue: number | null,
  thresholdUnit: StandardUnit | null,
  anyLabel = "Alle matchende tilbud",
): string {
  if (conditionType === "max_total_price" && thresholdValue !== null) {
    return `Maks. ${formatDanishPrice(thresholdValue)}`;
  }
  if (
    conditionType === "max_unit_price" &&
    thresholdValue !== null &&
    thresholdUnit !== null
  ) {
    return `Maks. ${formatDanishPrice(thresholdValue).replace(" kr.", "")} kr/${thresholdUnit}`;
  }
  return anyLabel;
}

function getRelativeLuminance(hexColor: string): number | null {
  const normalized = hexColor.trim().replace(/^#/, "");
  const fullHex =
    normalized.length === 3
      ? normalized
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : normalized;
  if (!/^[0-9a-fA-F]{6}$/.test(fullHex)) {
    return null;
  }
  const channels = [0, 2, 4].map((offset) => {
    const srgb = parseInt(fullHex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getChainBadgeStyle(backgroundColor: string): {
  backgroundColor: string;
  color: string;
} {
  const luminance = getRelativeLuminance(backgroundColor);
  const color = luminance !== null && luminance > 0.36 ? "#111827" : "#ffffff";
  return { backgroundColor, color };
}

/**
 * The key of an Offer and one of its Products in a Shopping List quantity
 * map: entries added for one Product of an Alternative Offer count apart from
 * its others (ADR-0010).
 */
export function offerProductQuantityKey(
  offerId: string,
  productId: string,
): string {
  return `${offerId}::${productId}`;
}

/** The unchecked Shopping List quantity of an Offer for one of its Products. */
export function getOfferProductShoppingListQuantity(
  offer: Pick<OfferDto, "id" | "mergedOfferIds">,
  productId: string,
  quantitiesByOfferProduct: ReadonlyMap<string, number> | undefined,
): number {
  if (!quantitiesByOfferProduct || quantitiesByOfferProduct.size === 0) {
    return 0;
  }
  let total = 0;
  for (const id of new Set([offer.id, ...(offer.mergedOfferIds ?? [])])) {
    total +=
      quantitiesByOfferProduct.get(offerProductQuantityKey(id, productId)) ?? 0;
  }
  return total;
}

/**
 * The Shopping List quantity an Offer's own add action adds to: for an
 * Alternative Offer only its entries without a Product, not those added for
 * one of its Products (ADR-0010).
 */
export function getOfferEntryShoppingListQuantity(
  offer: Pick<OfferDto, "id" | "mergedOfferIds" | "products">,
  quantitiesByOfferId: ReadonlyMap<string, number> | undefined,
  quantitiesByOfferProduct: ReadonlyMap<string, number> | undefined,
): number {
  const total = getOfferShoppingListQuantity(offer, quantitiesByOfferId);
  if (offer.products.length < 2) {
    return total;
  }
  let forProducts = 0;
  for (const product of offer.products) {
    forProducts += getOfferProductShoppingListQuantity(
      offer,
      product.id,
      quantitiesByOfferProduct,
    );
  }
  return total - forProducts;
}

/** Sum Shopping List quantities across an Offer's id and any collapsed mergedOfferIds. */
export function getOfferShoppingListQuantity(
  offer: Pick<OfferDto, "id" | "mergedOfferIds">,
  quantitiesByOfferId: ReadonlyMap<string, number> | undefined,
): number {
  if (!quantitiesByOfferId || quantitiesByOfferId.size === 0) {
    return 0;
  }
  const ids = offer.mergedOfferIds?.length
    ? new Set([offer.id, ...offer.mergedOfferIds])
    : [offer.id];
  let total = 0;
  for (const id of ids) {
    total += quantitiesByOfferId.get(id) ?? 0;
  }
  return total;
}
