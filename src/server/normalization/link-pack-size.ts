import type { UnitPriceValues } from "../../shared/product-unit-price.js";
import type { StandardUnit } from "../../shared/types.js";
import {
  calculateUnitPrice,
  formatDanishAmount,
  parseDanishNumber,
  resolveRawSize,
  resolveUnitSpec,
  round2,
  type UnitPriceInput,
  type UnitSpec,
} from "./unit-price.js";
import { UNIT_TOKEN_END } from "./unit-token.js";

/** The Unit Price and pack size text for some of an Offer's pack sizes. */
export interface PackSizesUnitPrice {
  unitPriceMin: number;
  unitPriceMax: number;
  standardUnit: StandardUnit;
  packSizeDisplay: string;
}

/** A size of one pack, in a unit symbol such as `g`, `cl` or `stk`. */
export interface PackSize {
  size: number;
  unitSymbol: string;
}

const PRICE_FORM =
  "(?:kr\\.?[ \\t]*\\d|\\d+(?:[.,]\\d{1,2}|[.,]?[-–]|[ \\t]*kr\\b|\\d))";
/** "pr. ½ kg", "pr. kg" or "pr. 100 g", with what stands around it. */
const PER_WEIGHT = new RegExp(
  `(\\d[ \\t]*kr\\.?[ \\t]*|\\d+[.,](?:\\d{1,2}|[-–])[ \\t]*|\\d{2,}[ \\t]*)?` +
    `(?<!\\p{L})pr\\.?[ \\t]*(?:(?:[½¼¾]|\\d+(?:[.,/]\\d+)?)[ \\t]*)?(?:kg|kilo|hg|gram|gr|g)${UNIT_TOKEN_END}` +
    `([ \\t.:(]*(?:(?:maks|max|min|op[ \\t]+til|ca|fra|kun)\\.?[ \\t]*)?${PRICE_FORM})?`,
  "giu",
);

/**
 * True when the price is for an amount of weight, not a pack ("PR. ½ KG").
 * With a price beside it, the amount is a printed Unit Price instead ("Pr. kg
 * max. 22,50", "13.90 pr. kg").
 */
function isSoldByWeight(title: string, description: string | null): boolean {
  return [...`${title}\n${description ?? ""}`.matchAll(PER_WEIGHT)].some(
    ([, priceBefore, priceAfter]) => !priceBefore && !priceAfter,
  );
}

interface PackAmount {
  size: number;
  spec: UnitSpec;
  /** The size in the standard unit. */
  base: number;
}

/** What a link's pack size text says: "6 x 33 cl", "0,5–1 l". */
interface PackSizeText {
  /** Left out for single packs. */
  multipackCount?: number;
  packs: readonly PackAmount[];
}

/** In the packs' own unit when they share one, otherwise in the standard unit. */
function formatPackSizeText({ multipackCount, packs }: PackSizeText): string {
  const sorted = [...packs].sort((a, b) => a.base - b.base);
  const smallest = sorted[0]!;
  const largest = sorted.at(-1)!;
  const sameUnit = packs.every(
    ({ spec }) => spec.displayUnit === smallest.spec.displayUnit,
  );
  const amounts = sameUnit
    ? [smallest.size, largest.size]
    : [smallest.base, largest.base];
  const unit = sameUnit ? smallest.spec.displayUnit : smallest.spec.standardUnit;
  const prefix = multipackCount === undefined ? "" : `${multipackCount} x `;
  return `${prefix}${[...new Set(amounts.map(formatDanishAmount))].join("–")} ${unit}`;
}

/**
 * Reads a text from {@link formatPackSizeText} back: a stored link has only
 * the text. Change the two together.
 */
function parsePackSizeText(display: string | null): PackSizeText | null {
  const match = /^(?:(\d+) x )?([\d,]+)(?:–([\d,]+))? (\S+)$/.exec(display ?? "");
  const spec = resolveUnitSpec(match?.[4]);
  if (!match || !spec) {
    return null;
  }
  return {
    multipackCount: match[1] === undefined ? undefined : Number(match[1]),
    packs: [match[2], match[3]].flatMap((amount) => {
      const size = amount === undefined ? null : parseDanishNumber(amount);
      return size === null ? [] : [{ size, spec, base: size * spec.factor }];
    }),
  };
}

/**
 * The range covering the own Unit Prices of two of an Offer's Products, or
 * all null when either has none, for the one link left when the two are
 * merged (ADR-0012). Both values are from {@link unitPriceForPackSizes}.
 */
export function coveringUnitPrice(
  a: UnitPriceValues,
  b: UnitPriceValues,
): UnitPriceValues {
  if (a.unitPriceMin === null || b.unitPriceMin === null) {
    return { unitPriceMin: null, unitPriceMax: null, packSizeDisplay: null };
  }
  const sizesA = parsePackSizeText(a.packSizeDisplay);
  const sizesB = parsePackSizeText(b.packSizeDisplay);
  return {
    unitPriceMin: Math.min(a.unitPriceMin, b.unitPriceMin),
    unitPriceMax: Math.max(
      a.unitPriceMax ?? a.unitPriceMin,
      b.unitPriceMax ?? b.unitPriceMin,
    ),
    packSizeDisplay:
      sizesA && sizesB
        ? formatPackSizeText({
            multipackCount: sizesA.multipackCount,
            packs: [...sizesA.packs, ...sizesB.packs],
          })
        : null,
  };
}

/**
 * The Unit Price an Offer gives for packs of the given sizes only, counting
 * packs (multi-buy, multipack) as the Offer's own Unit Price does. Sizes in
 * another unit than Tjek's structured size, or outside its range, are left
 * out. Null when no size is left, the pack count is a range or not known, or
 * the Offer is sold by weight (ADR-0012).
 */
export function unitPriceForPackSizes(
  input: UnitPriceInput,
  sizes: readonly PackSize[],
  relativeTolerance: number,
): PackSizesUnitPrice | null {
  const offerSize = resolveRawSize(input.rawQuantity);
  if (!offerSize || isSoldByWeight(input.title, input.description)) {
    return null;
  }
  const { packCount, multipackCount } = calculateUnitPrice(input);
  if (packCount === undefined) {
    return null;
  }

  const minBase = offerSize.minSize * offerSize.factor * (1 - relativeTolerance);
  const maxBase = offerSize.maxSize * offerSize.factor * (1 + relativeTolerance);
  const packs = sizes
    .flatMap(({ size, unitSymbol }) => {
      const spec = resolveUnitSpec(unitSymbol);
      return spec ? [{ size, spec, base: size * spec.factor }] : [];
    })
    .filter(
      ({ spec, base }) =>
        spec.standardUnit === offerSize.standardUnit &&
        base >= minBase &&
        base <= maxBase,
    )
    .sort((a, b) => a.base - b.base);
  const smallest = packs[0];
  const largest = packs.at(-1);
  if (!smallest || !largest) {
    return null;
  }

  return {
    unitPriceMin: round2(input.totalPrice / (packCount * largest.base)),
    unitPriceMax: round2(input.totalPrice / (packCount * smallest.base)),
    standardUnit: offerSize.standardUnit,
    packSizeDisplay: formatPackSizeText({ multipackCount, packs }),
  };
}
