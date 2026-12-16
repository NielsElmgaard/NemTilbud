/**
 * Primary price + Unit Price of an Offer (ADR-0009), shared by sync and
 * backfill so both derive identical prices from the same upstream data.
 */

import type { ExternalQuantity } from "../ingestion/circular-data-source.js";
import { type MemberPricing, parseMemberPricing } from "./member-pricing.js";
import { type NormalizedUnitPrice, normalizeUnitPrice } from "./unit-price.js";

export interface OfferPricingInput {
  chainId: string;
  title: string;
  description: string | null;
  /** Tjek `pricing.price`: the non-member price for dual-priced Offers. */
  upstreamPrice: number;
  rawQuantity: ExternalQuantity | null;
  isNonFood: boolean;
}

export interface OfferPricing {
  memberPricing: MemberPricing;
  unitPrice: NormalizedUnitPrice;
}

function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Without a pack size, Unit Price falls back to the first printed Unit Price,
 * which in dual-priced descriptions (`Pr. stk. 8,00 8.- Med Lidl Plus …`)
 * belongs to the upstream non-member price. Scale it to the member price so
 * the Unit Price always follows the primary price.
 */
function alignWithPrimaryPrice(
  unitPrice: NormalizedUnitPrice,
  primaryPrice: number,
  upstreamPrice: number,
): NormalizedUnitPrice {
  const isDualPriced = primaryPrice < upstreamPrice;
  const isPrintedFallback =
    unitPrice.packSizeDisplay === null && unitPrice.unitPriceMin !== null;
  if (!isDualPriced || !isPrintedFallback) {
    return unitPrice;
  }
  const ratio = primaryPrice / upstreamPrice;
  return {
    ...unitPrice,
    unitPriceMin:
      unitPrice.unitPriceMin === null ? null : roundPrice(unitPrice.unitPriceMin * ratio),
    unitPriceMax:
      unitPrice.unitPriceMax === null ? null : roundPrice(unitPrice.unitPriceMax * ratio),
  };
}

export function normalizeOfferPricing(input: OfferPricingInput): OfferPricing {
  const memberPricing = parseMemberPricing({
    chainId: input.chainId,
    description: input.description,
    upstreamPrice: input.upstreamPrice,
    rawQuantity: input.rawQuantity,
  });
  const unitPrice = normalizeUnitPrice({
    title: input.title,
    description: input.description,
    totalPrice: memberPricing.totalPrice,
    rawQuantity: input.rawQuantity,
    isNonFood: input.isNonFood,
  });
  return {
    memberPricing,
    unitPrice: alignWithPrimaryPrice(
      unitPrice,
      memberPricing.totalPrice,
      input.upstreamPrice,
    ),
  };
}
