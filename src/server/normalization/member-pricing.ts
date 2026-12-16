/**
 * Deterministic Member Requirement parsing (ADR-0001, ADR-0009).
 *
 * Tjek exposes a single `pricing.price` per Offer and hides chain app,
 * coupon and membership prices in the free-text description. This module
 * detects the Member Requirement and, when a lower member/app price can be
 * read safely, returns it as the Offer's primary price while keeping the
 * upstream (non-member) promotional price as a fallback.
 */

export interface MemberPricingInput {
  chainId: string;
  description: string | null;
  /** Tjek `pricing.price`: the only structured price on the upstream Offer. */
  upstreamPrice: number;
}

export interface MemberRequirement {
  /** Short display label, e.g. `Lidl Plus` or `Netto+`. */
  label: string;
  /** Minimum basket spend in kr. required to unlock the price, if stated. */
  minBasketSpend: number | null;
  /** True when a Member Requirement was found but no lower price could be parsed safely. */
  priceUnparsed: boolean;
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

/**
 * A chain loyalty program the parser recognizes. Each program decides whether
 * a description carries its Member Requirement and extracts candidate member
 * and non-member prices from it.
 */
interface MemberProgram {
  label: string;
  appliesTo(chainId: string, text: string): boolean;
  /** Explicit member/app total price stated in the description, if any. */
  extractMemberPrice(text: string): number | null;
  /** Explicit non-member price stated in the description, if any. */
  extractNonMemberPrice(text: string): number | null;
}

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

const LIDL_PLUS: MemberProgram = {
  label: "Lidl Plus",
  appliesTo: (chainId, text) =>
    LIDL_PLUS_PATTERN.test(text) ||
    (chainId === "lidl" && LIDL_COUPON_PATTERN.test(text)),
  extractMemberPrice: (text) =>
    findTotalPriceAfter(text, LIDL_WITH_PLUS_MARKER) ??
    findTotalPriceAfter(text, LIDL_COUPON_PATTERN),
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

const NETTO_PLUS: MemberProgram = {
  label: "Netto+",
  appliesTo: (chainId, text) =>
    NETTO_PLUS_PATTERN.test(text) ||
    (chainId === "netto" && NETTO_PLUS_PRICE_MARKER.test(text)),
  extractMemberPrice: (text) =>
    findTotalPriceAfter(text, NETTO_PLUS_PRICE_MARKER),
  extractNonMemberPrice: () => null,
};

const MEMBER_PROGRAMS: readonly MemberProgram[] = [LIDL_PLUS, NETTO_PLUS];

function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseMemberPricing(input: MemberPricingInput): MemberPricing {
  const { chainId, description, upstreamPrice } = input;
  const noMemberPricing: MemberPricing = {
    totalPrice: upstreamPrice,
    nonMemberPrice: null,
    memberRequirement: null,
  };
  if (!description) {
    return noMemberPricing;
  }

  const text = stripFootnoteMarkers(description);
  const program = MEMBER_PROGRAMS.find((candidate) =>
    candidate.appliesTo(chainId, text),
  );
  if (!program) {
    return noMemberPricing;
  }

  const memberRequirement: MemberRequirement = {
    label: program.label,
    minBasketSpend: null,
    priceUnparsed: false,
  };

  // Dual-priced: the description states a member price below the upstream price.
  const memberPrice = program.extractMemberPrice(text);
  if (memberPrice !== null && memberPrice < upstreamPrice) {
    return {
      totalPrice: roundPrice(memberPrice),
      nonMemberPrice: upstreamPrice,
      memberRequirement,
    };
  }

  // App-only: the upstream price already requires the program; keep any
  // stated non-member price when it is higher.
  const nonMemberPrice = program.extractNonMemberPrice(text);
  return {
    totalPrice: upstreamPrice,
    nonMemberPrice:
      nonMemberPrice !== null && nonMemberPrice > upstreamPrice
        ? roundPrice(nonMemberPrice)
        : null,
    memberRequirement,
  };
}

export function toMemberPricingColumns(
  pricing: MemberPricing,
): MemberPricingColumns {
  return {
    nonMemberPrice: pricing.nonMemberPrice,
    memberRequirementLabel: pricing.memberRequirement?.label ?? null,
    memberMinBasketSpend: pricing.memberRequirement?.minBasketSpend ?? null,
    memberPriceUnparsed: pricing.memberRequirement?.priceUnparsed ?? false,
  };
}
