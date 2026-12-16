/**
 * Deterministic Member Requirement parsing (ADR-0001, ADR-0009).
 *
 * Tjek exposes a single `pricing.price` per Offer and hides chain app,
 * coupon and membership prices in the free-text description. This module
 * detects the Member Requirement and, when a lower member/app price can be
 * read safely, returns it as the Offer's primary price while keeping the
 * upstream (non-member) promotional price as a fallback.
 */

import type { ExternalQuantity } from "../ingestion/circular-data-source.js";
import { UNIT_TOKEN_END } from "./unit-token.js";

export interface MemberPricingInput {
  chainId: string;
  description: string | null;
  /** Tjek `pricing.price`: the only structured price on the upstream Offer. */
  upstreamPrice: number;
  /** Structured pack size, used to derive a member total from a member Unit Price. */
  rawQuantity?: ExternalQuantity | null;
}

export interface MemberRequirement {
  /** Short display label, e.g. `Lidl Plus` or `Netto+`. */
  label: string;
  /** Minimum basket spend in kr. required to unlock the price, if stated. */
  minBasketSpend: number | null;
  /** True when a Member Requirement was found but no lower price could be parsed safely. */
  memberPriceUnparsed: boolean;
}

export interface MemberPricing {
  /** Primary price for the Offer: the lowest safely parsed price. */
  totalPrice: number;
  /** Non-member promotional price, kept only when the Offer is dual-priced. */
  nonMemberPrice: number | null;
  memberRequirement: MemberRequirement | null;
}

/** Persisted `offers` columns that carry {@link MemberPricing} metadata. */
export interface MemberPricingColumns {
  nonMemberPrice: number | null;
  memberRequirementLabel: string | null;
  memberMinBasketSpend: number | null;
  memberPriceUnparsed: boolean;
}

/** Copies only the {@link MemberPricingColumns} out of a wider Offer row. */
export function pickMemberPricingColumns(
  row: MemberPricingColumns,
): MemberPricingColumns {
  return {
    nonMemberPrice: row.nonMemberPrice,
    memberRequirementLabel: row.memberRequirementLabel,
    memberMinBasketSpend: row.memberMinBasketSpend,
    memberPriceUnparsed: row.memberPriceUnparsed,
  };
}

/**
 * Recognizes one kind of Member Requirement (a chain app, coupon or
 * membership): decides whether a description carries it and extracts
 * candidate member and non-member prices from it.
 */
interface MemberRequirementRule {
  labelFor(chainId: string): string;
  appliesTo(chainId: string, text: string): boolean;
  /** Explicit member/app total price stated in the description, if any. */
  extractMemberPrice(text: string, upstreamPrice: number): number | null;
  /** Explicit non-member price stated in the description, if any. */
  extractNonMemberPrice(text: string): number | null;
  /**
   * Marker after which a member-only Unit Price (`Pr. kg 5,00`) may follow
   * when the description prints no member total price.
   */
  memberUnitPriceMarker: RegExp | null;
  /** True when the description announces a separate member price (vs. app-only). */
  announcesMemberPrice(text: string): boolean;
}

/** Prices closer than half an øre are the same price. */
const PRICE_TOLERANCE = 0.005;

const PRICE_NUMBER = "(\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?)";

/** A Danish circular total price token such as `6.-`, `59.-` or `10:-`. */
const TOTAL_PRICE_TOKEN = new RegExp(`(?<![\\d,.])${PRICE_NUMBER}\\s*[.:],?-`);

/** Multi-buy clauses such as `Ta' 2 for 100.-` make a total incomparable with a single-pack price. */
const MULTI_BUY_PATTERN = /\bta['’]?\s*\d+\b|\b\d+\s+for\s+\d/i;

function parseDanishAmount(raw: string): number | null {
  const normalized = raw.replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Superscript footnote markers (`Lidl Plus³`) are noise for price parsing. */
function stripFootnoteMarkers(text: string): string {
  return text.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]/g, "");
}

/** First total price token in `text` after the first match of `marker`. */
function findTotalPriceAfter(text: string, marker: RegExp): number | null {
  const markerMatch = marker.exec(text);
  if (!markerMatch) {
    return null;
  }
  const tail = text.slice(markerMatch.index + markerMatch[0].length);
  if (MULTI_BUY_PATTERN.test(tail)) {
    return null;
  }
  const priceMatch = TOTAL_PRICE_TOKEN.exec(tail);
  return priceMatch ? parseDanishAmount(priceMatch[1] ?? "") : null;
}

const LIDL_PLUS_PATTERN = /\blidl\s*plus\b/i;
const LIDL_COUPON_PATTERN = /\bkuponpris\b/i;
const LIDL_WITH_PLUS_MARKER = /\bmed\s+lidl\s*plus\b/i;
const LIDL_WITHOUT_PLUS_PRICE = new RegExp(
  `\\bpris\\s+uden\\s+lidl\\s*plus\\s*:?\\s*${PRICE_NUMBER}`,
  "i",
);

const LIDL_PLUS: MemberRequirementRule = {
  labelFor: () => "Lidl Plus",
  appliesTo: (chainId, text) =>
    LIDL_PLUS_PATTERN.test(text) ||
    (chainId === "lidl" && LIDL_COUPON_PATTERN.test(text)),
  extractMemberPrice: (text) =>
    findTotalPriceAfter(text, LIDL_WITH_PLUS_MARKER) ??
    findTotalPriceAfter(text, LIDL_COUPON_PATTERN),
  memberUnitPriceMarker: LIDL_WITH_PLUS_MARKER,
  announcesMemberPrice: (text) =>
    LIDL_WITH_PLUS_MARKER.test(text) || LIDL_COUPON_PATTERN.test(text),
  extractNonMemberPrice: (text) => {
    if (MULTI_BUY_PATTERN.test(text)) {
      return null;
    }
    const match = LIDL_WITHOUT_PLUS_PRICE.exec(text);
    return match ? parseDanishAmount(match[1] ?? "") : null;
  },
};

const NETTO_PLUS_PATTERN = /\bnetto\s*(?:\+|plus\b)/i;
const NETTO_PLUS_PRICE_MARKER = /\+\s*pris\b/i;

const NETTO_PLUS: MemberRequirementRule = {
  labelFor: () => "Netto+",
  appliesTo: (chainId, text) =>
    NETTO_PLUS_PATTERN.test(text) ||
    (chainId === "netto" && NETTO_PLUS_PRICE_MARKER.test(text)),
  extractMemberPrice: (text) =>
    findTotalPriceAfter(text, NETTO_PLUS_PRICE_MARKER),
  extractNonMemberPrice: () => null,
  memberUnitPriceMarker: NETTO_PLUS_PATTERN,
  announcesMemberPrice: (text) => NETTO_PLUS_PRICE_MARKER.test(text),
};

/** Chains belonging to Coop, where membership prices require a Coop membership. */
const COOP_CHAIN_IDS = new Set([
  "365discount",
  "coop365",
  "kvickly",
  "superbrugsen",
  "dagli-brugsen",
  "brugsen",
  "irma",
]);

/** `medlemsbonus` is a generic bonus disclaimer, not a member price. */
const MEMBERSHIP_PATTERN = /\b(?:medlemsrabat|medlemspris|ikke-?medlem)/i;
const MEMBER_DISCOUNT_AMOUNT = new RegExp(
  `\\bmedlemsrabat\\s*:?\\s*(?:kr\\.?\\s*)?${PRICE_NUMBER}`,
  "i",
);
const EXPLICIT_MEMBER_PRICE = new RegExp(
  `\\b(?<!ikke-)medlemspris\\s*:?\\s*(?:kr\\.?\\s*)?${PRICE_NUMBER}`,
  "i",
);
const NON_MEMBER_PRICE = new RegExp(
  `\\b(?:pris\\s+)?ikke-?medlem(?:spris)?\\s*:?\\s*(?:kr\\.?\\s*)?${PRICE_NUMBER}`,
  "i",
);

const MEMBER_PRICE_ANNOUNCEMENT = /\b(?:medlemsrabat|(?<!ikke-)medlemspris)\b/i;

function matchAmount(pattern: RegExp, text: string): number | null {
  const match = pattern.exec(text);
  return match ? parseDanishAmount(match[1] ?? "") : null;
}

/**
 * Membership discounts (`Medlemsrabat`, `Medlemspris`, `Pris ikke-medlem`).
 * Labelled `Coop-medlem` at Coop Chains and generically elsewhere.
 */
const MEMBERSHIP: MemberRequirementRule = {
  labelFor: (chainId) => (COOP_CHAIN_IDS.has(chainId) ? "Coop-medlem" : "Medlem"),
  appliesTo: (_chainId, text) => MEMBERSHIP_PATTERN.test(text),
  extractMemberPrice: (text, upstreamPrice) => {
    const explicit = matchAmount(EXPLICIT_MEMBER_PRICE, text);
    if (explicit !== null) {
      return explicit;
    }
    const discount = matchAmount(MEMBER_DISCOUNT_AMOUNT, text);
    if (discount === null) {
      return null;
    }
    const nonMemberPrice = matchAmount(NON_MEMBER_PRICE, text);
    // A stated non-member price above upstream means upstream already is
    // the member price: subtracting the discount again would double-count.
    if (nonMemberPrice !== null && nonMemberPrice > upstreamPrice + PRICE_TOLERANCE) {
      return null;
    }
    const memberPrice = upstreamPrice - discount;
    return memberPrice > 0 ? memberPrice : null;
  },
  extractNonMemberPrice: (text) => matchAmount(NON_MEMBER_PRICE, text),
  memberUnitPriceMarker: null,
  announcesMemberPrice: (text) => MEMBER_PRICE_ANNOUNCEMENT.test(text),
};

/** Up to two words naming the app, e.g. `Coop`, `Rema 1000`. */
const APP_NAME = "(?:[\\p{L}\\p{N}+-]+\\s+){0,2}";
const APP_WORD = "app(?:en)?(?![\\p{L}\\p{N}_])";

/** `Kun med appen`, `Gælder kun i Coop app`, `Pris med Coop app`, `Coop app`, `App-pris`. */
const CHAIN_APP_PATTERN = new RegExp(
  `\\bkun\\s+(?:med|i|via)\\s+${APP_NAME}${APP_WORD}|\\bcoop[\\s-]*${APP_WORD}|\\bpris\\s+med\\s+${APP_NAME}${APP_WORD}|\\bapp-?pris\\b`,
  "iu",
);
/** Announces a separate app price (vs. an app-only Offer). */
const APP_PRICE_MARKER = new RegExp(
  `\\bpris\\s+med\\s+${APP_NAME}${APP_WORD}|\\bapp-?pris\\b`,
  "iu",
);
const APP_PRICE = new RegExp(
  `(?:\\bpris\\s+med\\s+${APP_NAME}${APP_WORD}|\\bapp-?pris\\b)\\s*:?\\s*(?:kr\\.?\\s*)?${PRICE_NUMBER}(?![\\d%])`,
  "iu",
);
const WITHOUT_APP_PRICE = new RegExp(
  `\\bpris\\s+uden\\s+${APP_NAME}${APP_WORD}\\s*:?\\s*(?:kr\\.?\\s*)?${PRICE_NUMBER}(?![\\d%])`,
  "iu",
);

/**
 * Safe generic fallback for chain apps without a dedicated rule (Coop app,
 * Rema 1000 app …). Reads a lower price only when it is explicitly labelled
 * as the app price; anything else keeps the upstream price.
 */
const CHAIN_APP: MemberRequirementRule = {
  labelFor: (chainId) => (COOP_CHAIN_IDS.has(chainId) ? "Coop app" : "App"),
  appliesTo: (_chainId, text) => CHAIN_APP_PATTERN.test(text),
  extractMemberPrice: (text) =>
    MULTI_BUY_PATTERN.test(text) ? null : matchAmount(APP_PRICE, text),
  extractNonMemberPrice: (text) =>
    MULTI_BUY_PATTERN.test(text) ? null : matchAmount(WITHOUT_APP_PRICE, text),
  memberUnitPriceMarker: null,
  announcesMemberPrice: (text) => APP_PRICE_MARKER.test(text),
};

const MEMBER_REQUIREMENT_RULES: readonly MemberRequirementRule[] = [
  LIDL_PLUS,
  NETTO_PLUS,
  MEMBERSHIP,
  CHAIN_APP,
];

/**
 * Minimum basket spend clause, e.g. `Kuponpris ved køb på min. 200 kr.`.
 * The amount is a condition, never a price, so the clause is removed before
 * any price is read. Membership fee sentences (`engangsbeløb på 200 kr.`)
 * do not match.
 */
const MIN_BASKET_SPEND_CLAUSE = new RegExp(
  `(?:\\bkuponpris\\s+)?\\bved\\s+køb\\s+(?:på|for|af)\\s+(?:min\\.?|minimum|mindst)\\s*${PRICE_NUMBER}\\s*kr\\.?`,
  "i",
);

function extractMinBasketSpend(text: string): {
  minBasketSpend: number | null;
  priceText: string;
} {
  const match = MIN_BASKET_SPEND_CLAUSE.exec(text);
  if (!match) {
    return { minBasketSpend: null, priceText: text };
  }
  return {
    minBasketSpend: parseDanishAmount(match[1] ?? ""),
    priceText: text.replace(match[0], " "),
  };
}

type MeasureUnit = "kg" | "l";

const MEASURE_FACTORS: Record<string, { unit: MeasureUnit; factor: number }> = {
  kg: { unit: "kg", factor: 1 },
  kilo: { unit: "kg", factor: 1 },
  g: { unit: "kg", factor: 0.001 },
  gr: { unit: "kg", factor: 0.001 },
  l: { unit: "l", factor: 1 },
  ltr: { unit: "l", factor: 1 },
  liter: { unit: "l", factor: 1 },
  dl: { unit: "l", factor: 0.1 },
  cl: { unit: "l", factor: 0.01 },
  ml: { unit: "l", factor: 0.001 },
};

/** `Pr. kg 5,00`, `Pr. liter 42,67`, `Kg-pris 24,58`; `max.` marks a range. */
const MEMBER_UNIT_PRICE = new RegExp(
  `\\b(?:pr\\.?\\s*(kg|kilo|liter|ltr|l)${UNIT_TOKEN_END}\\.?|(kg|kilo|liter|l)[\\s.-]*pris)\\s*:?\\s*(max\\.?\\s*|maks\\.?\\s*)?${PRICE_NUMBER}`,
  "iu",
);

type MemberUnitPrice =
  | { kind: "none" }
  | { kind: "ambiguous" }
  | { kind: "derived"; totalPrice: number; tolerance: number };

function findMemberUnitPrice(
  text: string,
  marker: RegExp,
): { unit: MeasureUnit; value: number; isRange: boolean } | null {
  const markerMatch = marker.exec(text);
  if (!markerMatch) {
    return null;
  }
  const tail = text.slice(markerMatch.index + markerMatch[0].length);
  const match = MEMBER_UNIT_PRICE.exec(tail);
  if (!match) {
    return null;
  }
  const unitToken = (match[1] ?? match[2] ?? "").toLowerCase();
  const measure = MEASURE_FACTORS[unitToken];
  const value = parseDanishAmount(match[4] ?? "");
  if (!measure || value === null) {
    return null;
  }
  return { unit: measure.unit, value, isRange: Boolean(match[3]) };
}

/** Pack quantity in `unit` from the structured quantity, or null if absent/ambiguous. */
function packQuantityFromRaw(
  rawQuantity: ExternalQuantity | null | undefined,
  unit: MeasureUnit,
): number | "ambiguous" | null {
  if (!rawQuantity || rawQuantity.sizeFrom == null) {
    return null;
  }
  const measure =
    MEASURE_FACTORS[(rawQuantity.unitSymbol ?? "").trim().toLowerCase()];
  if (!measure || measure.unit !== unit) {
    return null;
  }
  const sizeTo = rawQuantity.sizeTo ?? rawQuantity.sizeFrom;
  const piecesFrom = rawQuantity.piecesFrom ?? 1;
  const piecesTo = rawQuantity.piecesTo ?? piecesFrom;
  if (sizeTo !== rawQuantity.sizeFrom || piecesTo !== piecesFrom) {
    return "ambiguous";
  }
  const quantity = rawQuantity.sizeFrom * measure.factor * Math.max(piecesFrom, 1);
  return quantity > 0 ? quantity : null;
}

const TEXT_PACK_SIZE = new RegExp(
  `(?<![\\d,.])(\\d+(?:,\\d+)?)\\s*(kg|kilo|gr|g|ltr|liter|l|dl|cl|ml)${UNIT_TOKEN_END}`,
  "giu",
);
const TEXT_RANGE_OR_MULTIPACK = new RegExp(
  `\\d\\s*(?:[-–]|til)\\s*\\d+(?:,\\d+)?\\s*(?:kg|g|l|dl|cl|ml)${UNIT_TOKEN_END}|\\d\\s*x\\s*\\d`,
  "iu",
);

/** Pack quantity in `unit` printed in the description, when exactly one is stated. */
function packQuantityFromText(
  text: string,
  unit: MeasureUnit,
): number | "ambiguous" | null {
  if (TEXT_RANGE_OR_MULTIPACK.test(text)) {
    return "ambiguous";
  }
  const quantities = new Set<number>();
  for (const match of text.matchAll(TEXT_PACK_SIZE)) {
    const measure = MEASURE_FACTORS[(match[2] ?? "").toLowerCase()];
    const amount = parseDanishAmount(match[1] ?? "");
    if (measure && measure.unit === unit && amount !== null) {
      quantities.add(Math.round(amount * measure.factor * 1e6) / 1e6);
    }
  }
  if (quantities.size > 1) {
    return "ambiguous";
  }
  const [quantity] = quantities;
  return quantity ?? null;
}

function resolvePackQuantity(
  text: string,
  rawQuantity: ExternalQuantity | null | undefined,
  unit: MeasureUnit,
): number | null {
  const fromRaw = packQuantityFromRaw(rawQuantity, unit);
  const fromText = packQuantityFromText(text, unit);
  if (fromRaw === "ambiguous" || fromText === "ambiguous") {
    return null;
  }
  if (fromRaw !== null && fromText !== null && Math.abs(fromRaw - fromText) > 1e-6) {
    return null;
  }
  return fromRaw ?? fromText;
}

/**
 * Printed member Unit Prices are rounded to øre, so `pack × Unit Price` can
 * be off by up to half an øre per unit. Snap to the nearest whole krone, half
 * krone or 5 øre that lies within that rounding error.
 */
function snapToCircularPrice(value: number, tolerance: number): number {
  for (const step of [1, 0.5, 0.05]) {
    const snapped = Math.round(value / step) * step;
    if (Math.abs(snapped - value) <= tolerance) {
      return roundPrice(snapped);
    }
  }
  return roundPrice(value);
}

function deriveFromMemberUnitPrice(
  text: string,
  marker: RegExp | null,
  rawQuantity: ExternalQuantity | null | undefined,
): MemberUnitPrice {
  if (!marker) {
    return { kind: "none" };
  }
  const unitPrice = findMemberUnitPrice(text, marker);
  if (!unitPrice) {
    return { kind: "none" };
  }
  if (unitPrice.isRange) {
    return { kind: "ambiguous" };
  }
  const packQuantity = resolvePackQuantity(text, rawQuantity, unitPrice.unit);
  if (packQuantity === null) {
    return { kind: "ambiguous" };
  }
  const tolerance = packQuantity * 0.005 + 1e-9;
  return {
    kind: "derived",
    totalPrice: snapToCircularPrice(packQuantity * unitPrice.value, tolerance),
    tolerance: Math.max(tolerance, 0.01),
  };
}

function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseMemberPricing(input: MemberPricingInput): MemberPricing {
  const { chainId, description, upstreamPrice, rawQuantity } = input;
  const noMemberPricing: MemberPricing = {
    totalPrice: upstreamPrice,
    nonMemberPrice: null,
    memberRequirement: null,
  };
  if (!description) {
    return noMemberPricing;
  }

  const text = stripFootnoteMarkers(description);
  const rule = MEMBER_REQUIREMENT_RULES.find((candidate) =>
    candidate.appliesTo(chainId, text),
  );
  if (!rule) {
    return noMemberPricing;
  }

  const { minBasketSpend, priceText } = extractMinBasketSpend(text);
  const memberRequirement: MemberRequirement = {
    label: rule.labelFor(chainId),
    minBasketSpend,
    memberPriceUnparsed: false,
  };

  // Dual-priced: the description states a member price below the upstream price.
  const memberPrice = rule.extractMemberPrice(priceText, upstreamPrice);
  if (memberPrice !== null && memberPrice < upstreamPrice - PRICE_TOLERANCE) {
    return {
      totalPrice: roundPrice(memberPrice),
      nonMemberPrice: upstreamPrice,
      memberRequirement,
    };
  }

  // Unit-price-only: derive the member total from pack size × member Unit Price.
  const derived = deriveFromMemberUnitPrice(
    priceText,
    rule.memberUnitPriceMarker,
    rawQuantity,
  );
  if (
    derived.kind === "derived" &&
    derived.totalPrice < upstreamPrice - derived.tolerance
  ) {
    return {
      totalPrice: derived.totalPrice,
      nonMemberPrice: upstreamPrice,
      memberRequirement,
    };
  }

  // App-only: the upstream price already carries the Member Requirement; keep any
  // stated non-member price when it is higher.
  const nonMemberPrice = rule.extractNonMemberPrice(priceText);
  if (nonMemberPrice !== null && nonMemberPrice > upstreamPrice + PRICE_TOLERANCE) {
    return {
      totalPrice: upstreamPrice,
      nonMemberPrice: roundPrice(nonMemberPrice),
      memberRequirement,
    };
  }

  // The stated member price equals the upstream price: app-only, confirmed.
  const confirmsUpstream =
    (memberPrice !== null &&
      Math.abs(memberPrice - upstreamPrice) <= PRICE_TOLERANCE) ||
    (derived.kind === "derived" &&
      Math.abs(derived.totalPrice - upstreamPrice) <= derived.tolerance);
  // Otherwise a member price was announced but could not be read safely:
  // keep the upstream price without guessing and flag it for the detail view.
  const memberPriceUnparsed =
    !confirmsUpstream &&
    (derived.kind !== "none" || rule.announcesMemberPrice(priceText));

  return {
    totalPrice: upstreamPrice,
    nonMemberPrice: null,
    memberRequirement: { ...memberRequirement, memberPriceUnparsed },
  };
}

export function toMemberPricingColumns(
  pricing: MemberPricing,
): MemberPricingColumns {
  return {
    nonMemberPrice: pricing.nonMemberPrice,
    memberRequirementLabel: pricing.memberRequirement?.label ?? null,
    memberMinBasketSpend: pricing.memberRequirement?.minBasketSpend ?? null,
    memberPriceUnparsed: pricing.memberRequirement?.memberPriceUnparsed ?? false,
  };
}
