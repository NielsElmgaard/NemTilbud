import type { UnitPriceValues } from "../../shared/product-unit-price.js";
import type { StandardUnit } from "../../shared/types.js";
import type { ExternalQuantity } from "../ingestion/circular-data-source.js";
import { UNIT_TOKEN_END } from "./unit-token.js";

export interface UnitPriceInput {
  title: string;
  description: string | null;
  totalPrice: number;
  rawQuantity: ExternalQuantity | null;
  isNonFood?: boolean;
}

export interface NormalizedUnitPrice {
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
}

interface UnitSpec {
  standardUnit: StandardUnit;
  factor: number;
  displayUnit: string;
}

interface ParsedUnitPriceCandidate {
  unitPriceMin: number;
  unitPriceMax: number;
  standardUnit: StandardUnit;
  isRange: boolean;
  packSizeDisplay: string | null;
  /**
   * How many packs of the size the price was divided by; left out when that
   * is a range or not known.
   */
  packCount?: number;
  /**
   * The part of the pack count that is a multipack ("6 x 33 cl"), not a
   * multi-buy; left out for single packs and when the count is a range.
   */
  multipackCount?: number;
}

const LIMIT_CLAUSE_PATTERNS: readonly RegExp[] = [
  /ved\s+køb\s+af\s+flere\s+end\b.*/i,
  /\b(?:maks\.?|max\.?|højst)\s*\d+\s*(?:stk\.?|pk\.?|pakker?|fl\.?|flasker?|dåser?|poser?|kasser?|rammer?|bakker?|ark|ruller?|kapsler?|tabs)\b.*/i,
  /\b(?:normalpris|førpris|vejl\.?\s*pris|herefter|derefter)\b.*/i,
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseDanishNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (cleaned === "½" || cleaned === "1/2") {
    return 0.5;
  }
  if (cleaned === "¼" || cleaned === "1/4") {
    return 0.25;
  }
  if (cleaned === "¾" || cleaned === "3/4") {
    return 0.75;
  }

  let normalized = cleaned;
  // Handle Danish thousands separator like 1.250,50 or 2.800
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else {
    normalized = normalized.replace(",", ".");
  }

  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return num;
}

function formatDanishAmount(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) {
    return String(Math.round(rounded));
  }
  return String(rounded).replace(".", ",");
}

function resolveUnitSpec(rawUnit: string | null | undefined): UnitSpec | null {
  if (!rawUnit) {
    return null;
  }
  const u = rawUnit.trim().toLowerCase().replace(/\.$/, "");
  switch (u) {
    case "kg":
    case "kilo":
      return { standardUnit: "kg", factor: 1, displayUnit: "kg" };
    case "g":
    case "gr":
    case "gram":
      return { standardUnit: "kg", factor: 0.001, displayUnit: "g" };
    case "l":
    case "ltr":
    case "liter":
    case "litre":
      return { standardUnit: "l", factor: 1, displayUnit: "l" };
    case "dl":
      return { standardUnit: "l", factor: 0.1, displayUnit: "dl" };
    case "cl":
      return { standardUnit: "l", factor: 0.01, displayUnit: "cl" };
    case "ml":
      return { standardUnit: "l", factor: 0.001, displayUnit: "ml" };
    case "stk":
    case "pcs":
    case "pc":
    case "pak":
    case "ark":
    case "rl":
    case "ruller":
    case "rulle":
    case "vask":
    case "vaske":
    case "kapsler":
    case "tabs":
    case "bleer":
    case "poser":
    case "dåser":
    case "flasker":
      return { standardUnit: "stk", factor: 1, displayUnit: "stk." };
    default:
      return null;
  }
}

function stripPurchaseLimitClauses(description: string | null): string {
  if (!description) {
    return "";
  }
  const cleanedLines: string[] = [];
  for (const rawLine of description.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) {
      continue;
    }
    for (const pattern of LIMIT_CLAUSE_PATTERNS) {
      line = line.replace(pattern, "").trim();
    }
    if (line.length > 0) {
      cleanedLines.push(line);
    }
  }
  return cleanedLines.join("\n");
}

function detectDrainedWeight(
  combinedText: string,
  totalPrice: number,
  minBuyQuantity: number,
): ParsedUnitPriceCandidate | null {
  const drainedRe = new RegExp(
    `\\b(\\d+(?:[.,]\\d+)?)[ \\t]*\\/[ \\t]*(\\d+(?:[.,]\\d+)?)[ \\t]*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml)${UNIT_TOKEN_END}`,
    "iu",
  );
  const match = drainedRe.exec(combinedText);
  if (!match) {
    return null;
  }

  const v1 = parseDanishNumber(match[1] ?? "");
  const v2 = parseDanishNumber(match[2] ?? "");
  const spec = resolveUnitSpec(match[3]);
  if (v1 === null || v2 === null || !spec || v1 >= v2) {
    return null;
  }

  // Exclude standard fractional weights such as "1/2 kg", "1/4 kg", "3/4 kg"
  const isFraction =
    (v1 === 1 && (v2 === 2 || v2 === 4)) || (v1 === 3 && v2 === 4);
  if (isFraction) {
    return null;
  }

  const effectiveCount = Math.max(minBuyQuantity, 1);
  const totalBase = effectiveCount * v1 * spec.factor;
  if (totalBase <= 0) {
    return null;
  }

  const unitPrice = round2(totalPrice / totalBase);
  return {
    unitPriceMin: unitPrice,
    unitPriceMax: unitPrice,
    standardUnit: spec.standardUnit,
    isRange: false,
    packSizeDisplay: `${formatDanishAmount(v1)} ${spec.displayUnit}`,
    packCount: effectiveCount,
  };
}

function stripMultiBuyPhrases(text: string): string {
  return text.replace(
    /\b(?:tag\s+|ta['’]?\s+|køb\s+)?\d{1,2}\s*(?:stk\.?|pk\.?|pakker?|poser?|dåser?|flasker?|bakker?|glas|bægre|ruller?|bdt\.?|bundter?)\s+for\s+(?:kr\.?\s*)?\d+(?:[.,]\d{1,2})?(?:\s*(?:kr\.?|\.?[-–]|,[-–]))?/gi,
    " ",
  );
}

function detectMixedMultipack(
  combinedText: string,
  totalPrice: number,
  minBuyQuantity: number,
): ParsedUnitPriceCandidate | null {
  const cleaned = stripMultiBuyPhrases(combinedText);
  const unitPart = "(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\\.?|pcs)";
  const numPart = "(\\d+(?:[.,]\\d+)?)";
  const mixedRe = new RegExp(
    `\\b(?:(\\d{1,3})[ \\t]*[x×][ \\t]*)?${numPart}(?:[ \\t]*${unitPart})?[ \\t]+(?:eller|el\\.?)[ \\t]+(?:(\\d{1,3})[ \\t]*[x×][ \\t]*)?${numPart}[ \\t]*${unitPart}${UNIT_TOKEN_END}`,
    "iu",
  );
  const match = mixedRe.exec(cleaned);
  if (!match) {
    return null;
  }

  const count1 = match[1] ? Number(match[1]) : 1;
  const size1 = parseDanishNumber(match[2] ?? "");
  const spec2 = resolveUnitSpec(match[6]);
  const spec1 = match[3] ? resolveUnitSpec(match[3]) : spec2;
  const count2 = match[4] ? Number(match[4]) : 1;
  const size2 = parseDanishNumber(match[5] ?? "");

  if (
    !Number.isInteger(count1) ||
    !Number.isInteger(count2) ||
    (count1 < 2 && count2 < 2) ||
    size1 === null ||
    size2 === null ||
    !spec1 ||
    !spec2 ||
    spec1.standardUnit !== spec2.standardUnit
  ) {
    return null;
  }

  const total1Base = count1 * size1 * spec1.factor;
  const total2Base = count2 * size2 * spec2.factor;
  const minBase = Math.min(total1Base, total2Base);
  const maxBase = Math.max(total1Base, total2Base);
  if (minBase <= 0 || maxBase <= 0) {
    return null;
  }

  const effectiveCount = Math.max(minBuyQuantity, 1);
  const unitPriceMin = round2(totalPrice / (effectiveCount * maxBase));
  const unitPriceMax = round2(totalPrice / (effectiveCount * minBase));

  let packSizeDisplay: string;
  if (spec1.displayUnit === spec2.displayUnit) {
    const minVal = Math.min(count1 * size1, count2 * size2);
    const maxVal = Math.max(count1 * size1, count2 * size2);
    packSizeDisplay =
      minVal === maxVal
        ? `${formatDanishAmount(minVal)} ${spec2.displayUnit}`
        : `${formatDanishAmount(minVal)}–${formatDanishAmount(maxVal)} ${spec2.displayUnit}`;
  } else {
    packSizeDisplay =
      minBase === maxBase
        ? `${formatDanishAmount(minBase)} ${spec2.standardUnit}`
        : `${formatDanishAmount(minBase)}–${formatDanishAmount(maxBase)} ${spec2.standardUnit}`;
  }

  return {
    unitPriceMin,
    unitPriceMax,
    standardUnit: spec2.standardUnit,
    isRange: minBase !== maxBase,
    packSizeDisplay,
    packCount: count1 === count2 ? effectiveCount * count1 : undefined,
    multipackCount: count1 === count2 ? count1 : undefined,
  };
}

interface MultipackSpec {
  countMin: number;
  countMax: number;
  sizeMin: number;
  sizeMax: number;
  spec: UnitSpec;
  display: string;
}

function detectMultipackCount(text: string): MultipackSpec | null {
  const multipackRe = new RegExp(
    `\\b(\\d{1,3})(?:\\s*[-–]\\s*(\\d{1,3}))?\\s*[x×]\\s*(\\d+(?:[.,]\\d+)?)(?:\\s*[-–]\\s*(\\d+(?:[.,]\\d+)?))?\\s*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\\.?|pcs)${UNIT_TOKEN_END}`,
    "iu",
  );
  const match = multipackRe.exec(text);
  if (!match) {
    return null;
  }

  const c1 = Number(match[1]);
  const c2 = match[2] ? Number(match[2]) : c1;
  const sizeMin = parseDanishNumber(match[3] ?? "");
  const sizeMax = match[4] ? parseDanishNumber(match[4]) : sizeMin;
  const spec = resolveUnitSpec(match[5]);

  if (
    !Number.isInteger(c1) ||
    !Number.isInteger(c2) ||
    c1 < 2 ||
    c2 < 2 ||
    sizeMin === null ||
    sizeMax === null ||
    !spec
  ) {
    return null;
  }

  const countMin = Math.min(c1, c2);
  const countMax = Math.max(c1, c2);
  const minVal = Math.min(sizeMin, sizeMax);
  const maxVal = Math.max(sizeMin, sizeMax);
  const countText =
    countMin === countMax ? `${countMin}` : `${countMin}–${countMax}`;
  const sizeText =
    minVal === maxVal
      ? `${formatDanishAmount(minVal)} ${spec.displayUnit}`
      : `${formatDanishAmount(minVal)}–${formatDanishAmount(maxVal)} ${spec.displayUnit}`;

  return {
    countMin,
    countMax,
    sizeMin: minVal,
    sizeMax: maxVal,
    spec,
    display: `${countText} x ${sizeText}`,
  };
}

function detectMinBuyQuantity(
  combinedText: string,
  totalPrice: number,
  rawQuantity: ExternalQuantity | null,
): number {
  const multiBuyRe =
    /\b(?:tag\s+|ta['’]?\s+|køb\s+)?(\d{1,2})\s*(?:stk\.?|pk\.?|pakker?|poser?|dåser?|flasker?|bakker?|glas|bægre|ruller?|bdt\.?|bundter?)?\s+for\s+(?:kr\.?\s*)?(\d+(?:[.,]\d{1,2})?)(?:\s*(?:kr\.?|\.?[-–]|,[-–]))?/i;
  const multiBuyMatch = multiBuyRe.exec(combinedText);
  if (multiBuyMatch) {
    const qty = Number(multiBuyMatch[1]);
    const statedPrice = parseDanishNumber(multiBuyMatch[2] ?? "");
    if (
      Number.isInteger(qty) &&
      qty >= 2 &&
      (statedPrice === null || Math.abs(statedPrice - totalPrice) <= Math.max(1, totalPrice * 0.15))
    ) {
      return qty;
    }
  }

  const explicitMinRe =
    /\b(?:min\.?|køb\s+(?:mindst\s+)?)\s*(\d{1,2})\s*(?:stk\.?|pk\.?|pakker?|fl\.?|flasker?|dåser?|poser?)/i;
  const minMatch = explicitMinRe.exec(combinedText);
  if (minMatch) {
    const qty = Number(minMatch[1]);
    if (Number.isInteger(qty) && qty >= 2) {
      return qty;
    }
  }

  if (
    rawQuantity?.piecesMin != null &&
    Number.isFinite(rawQuantity.piecesMin) &&
    rawQuantity.piecesMin > 1
  ) {
    return Math.round(rawQuantity.piecesMin);
  }

  return 1;
}

const NON_PROMOTIONAL_EXPLICIT_CLAUSE_PATTERNS: readonly RegExp[] = [
  /\b(?:pris\s+)?uden\s+(?:lidl\s+plus|coop(?:\s+app)?|medlemskort|medlemskab|plus|app)\b[^.\n]*(?:\.\s*(?:pr\.?\s*(?:stk|kg|l)\.?)?)?/gi,
  /\bikke-?medlemspris\b.*/i,
  /\b(?:medlemsrabat|medlemspris)\b.*/i,
];

function stripNonPromotionalExplicitClauses(line: string): string {
  let cleaned = line;
  for (const pattern of NON_PROMOTIONAL_EXPLICIT_CLAUSE_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned.trim();
}

function parseExplicitUnitPrice(
  cleanedDescription: string,
): ParsedUnitPriceCandidate | null {
  if (!cleanedDescription) {
    return null;
  }

  const num = "(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)";

  for (const line of cleanedDescription.split(/\r?\n/)) {
    const rawTrimmed = line.trim();
    if (!rawTrimmed || /\b(?:medlemsrabat|medlemspris)\b/i.test(rawTrimmed)) {
      continue;
    }
    const trimmed = stripNonPromotionalExplicitClauses(rawTrimmed);
    if (!trimmed) {
      continue;
    }

    // Range prefix: "Pr. kg 16,67-26,32" or "Literpris 8,21-10,50"
    const prefixRangeRe = new RegExp(
      `\\b(?:pr\\.?[ \\t]*(kg|kilo|liter|ltr|l|stk\\.?)|((?:kilo|kg|liter|l|stk\\.?)[ \\t.-]*pris))[ \\t]*:?[ \\t]*(?:fra[ \\t]+)?(${num})(?:[-–]|[ \\t]+[-–][ \\t]+|[ \\t]+til[ \\t]+)(${num})(?![ \\t]*%)`,
      "i",
    );
    const prefixRangeMatch = prefixRangeRe.exec(trimmed);
    if (prefixRangeMatch) {
      const unitToken = prefixRangeMatch[1] ?? prefixRangeMatch[2] ?? "";
      const standardUnit = resolveExplicitUnitToken(unitToken);
      const v1 = parseDanishNumber(prefixRangeMatch[3] ?? "");
      const v2 = parseDanishNumber(prefixRangeMatch[4] ?? "");
      if (standardUnit && v1 !== null && v2 !== null) {
        const min = round2(Math.min(v1, v2));
        const max = round2(Math.max(v1, v2));
        return {
          unitPriceMin: min,
          unitPriceMax: max,
          standardUnit,
          isRange: min !== max,
          packSizeDisplay: null,
        };
      }
    }

    // Range suffix: "16,67–26,32 pr. kg" or "16,67-26,32 kr./kg"
    const suffixRangeRe = new RegExp(
      `(?<![\\d.,])(${num})(?:[-–]|[ \\t]+[-–][ \\t]+)(${num})[ \\t]*(?:kr\\.?[ \\t]*\\/[ \\t]*|pr\\.?[ \\t]*)(kg|kilo|liter|ltr|l|stk\\.?)${UNIT_TOKEN_END}`,
      "iu",
    );
    const suffixRangeMatch = suffixRangeRe.exec(trimmed);
    if (suffixRangeMatch) {
      const v1 = parseDanishNumber(suffixRangeMatch[1] ?? "");
      const v2 = parseDanishNumber(suffixRangeMatch[2] ?? "");
      const standardUnit = resolveExplicitUnitToken(suffixRangeMatch[3] ?? "");
      if (standardUnit && v1 !== null && v2 !== null) {
        const min = round2(Math.min(v1, v2));
        const max = round2(Math.max(v1, v2));
        return {
          unitPriceMin: min,
          unitPriceMax: max,
          standardUnit,
          isRange: min !== max,
          packSizeDisplay: null,
        };
      }
    }

    // Single prefix: "Pr. kg 24,17", "Pr. kg max. 26,32", "Literpris 8,21", "Stk. pris 2,50"
    const prefixSingleRe = new RegExp(
      `\\b(?:pr\\.?[ \\t]*(kg|kilo|liter|ltr|l|stk\\.?)|((?:kilo|kg|liter|l|stk\\.?)[ \\t.-]*pris))[ \\t]*:?[ \\t]*(?:maks\\.?[ \\t]*|max\\.?[ \\t]*|op[ \\t]+til[ \\t]+|ca\\.?[ \\t]*)?(?:kr\\.?[ \\t]*)?(${num})`,
      "i",
    );
    const prefixSingleMatch = prefixSingleRe.exec(trimmed);
    if (prefixSingleMatch) {
      const unitToken = prefixSingleMatch[1] ?? prefixSingleMatch[2] ?? "";
      const standardUnit = resolveExplicitUnitToken(unitToken);
      const val = parseDanishNumber(prefixSingleMatch[3] ?? "");
      if (standardUnit && val !== null) {
        const rounded = round2(val);
        return {
          unitPriceMin: rounded,
          unitPriceMax: rounded,
          standardUnit,
          isRange: false,
          packSizeDisplay: null,
        };
      }
    }

    // Single suffix: "13.90 pr. kg", "290.00 pr. liter", "8,21 kr./l", "2,50 kr/stk"
    const suffixSingleRe = new RegExp(
      `(?<![\\d.,])(${num})[ \\t]*(?:kr\\.?[ \\t]*\\/[ \\t]*|kr\\.?[ \\t]+pr\\.?[ \\t]*|pr\\.?[ \\t]*)(kg|kilo|liter|ltr|l|stk\\.?)${UNIT_TOKEN_END}`,
      "iu",
    );
    const suffixSingleMatch = suffixSingleRe.exec(trimmed);
    if (suffixSingleMatch) {
      const val = parseDanishNumber(suffixSingleMatch[1] ?? "");
      const standardUnit = resolveExplicitUnitToken(suffixSingleMatch[2] ?? "");
      if (standardUnit && val !== null) {
        const rounded = round2(val);
        return {
          unitPriceMin: rounded,
          unitPriceMax: rounded,
          standardUnit,
          isRange: false,
          packSizeDisplay: null,
        };
      }
    }
  }

  return null;
}

function resolveExplicitUnitToken(token: string): StandardUnit | null {
  const lower = token.toLowerCase();
  if (lower.includes("kg") || lower.includes("kilo")) {
    return "kg";
  }
  if (lower.includes("liter") || lower.includes("ltr") || /^l(?:[\s.-]*pris)?$/.test(lower)) {
    return "l";
  }
  if (lower.includes("stk")) {
    return "stk";
  }
  return null;
}

interface RawSize {
  minSize: number;
  maxSize: number;
  standardUnit: StandardUnit;
  factor: number;
  displayUnit: string;
}

/** The size range of one pack that Tjek's structured quantity gives. */
function resolveRawSize(rawQuantity: ExternalQuantity | null): RawSize | null {
  if (!rawQuantity) {
    return null;
  }

  const sizeFrom = rawQuantity.sizeFrom;
  const sizeTo = rawQuantity.sizeTo ?? sizeFrom;
  if (
    sizeFrom === null ||
    sizeTo === null ||
    !Number.isFinite(sizeFrom) ||
    !Number.isFinite(sizeTo) ||
    sizeFrom <= 0 ||
    sizeTo <= 0
  ) {
    return null;
  }

  const minSize = Math.min(sizeFrom, sizeTo);
  const maxSize = Math.max(sizeFrom, sizeTo);

  const siSpec = resolveUnitSpec(rawQuantity.siUnitSymbol);
  const displaySpec = resolveUnitSpec(rawQuantity.unitSymbol);

  let standardUnit: StandardUnit | null = null;
  let factor: number | null = null;
  let displayUnit = rawQuantity.unitSymbol ?? "";

  if (siSpec && rawQuantity.siFactor != null && rawQuantity.siFactor > 0) {
    standardUnit = siSpec.standardUnit;
    factor = rawQuantity.siFactor;
    displayUnit = displaySpec?.displayUnit ?? siSpec.displayUnit;
  } else if (displaySpec) {
    standardUnit = displaySpec.standardUnit;
    factor = displaySpec.factor;
    displayUnit = displaySpec.displayUnit;
  }

  if (!standardUnit || factor === null) {
    return null;
  }
  return { minSize, maxSize, standardUnit, factor, displayUnit };
}

function computeFromRawQuantity(
  rawQuantity: ExternalQuantity | null,
  totalPrice: number,
  minBuyQuantity: number,
  ignoreRawPieces = false,
): ParsedUnitPriceCandidate | null {
  const rawSize = resolveRawSize(rawQuantity);
  if (!rawQuantity || !rawSize) {
    return null;
  }
  const { minSize, maxSize, standardUnit, factor, displayUnit } = rawSize;

  const rawPiecesFrom =
    !ignoreRawPieces &&
    rawQuantity.piecesFrom != null &&
    Number.isFinite(rawQuantity.piecesFrom) &&
    rawQuantity.piecesFrom > 1
      ? Math.round(rawQuantity.piecesFrom)
      : 1;
  const rawPiecesTo =
    !ignoreRawPieces &&
    rawQuantity.piecesTo != null &&
    Number.isFinite(rawQuantity.piecesTo) &&
    rawQuantity.piecesTo > rawPiecesFrom
      ? Math.round(rawQuantity.piecesTo)
      : rawPiecesFrom;
  const minPieces = Math.min(rawPiecesFrom, rawPiecesTo);
  const maxPieces = Math.max(rawPiecesFrom, rawPiecesTo);
  const effectiveMinCount = Math.max(minBuyQuantity, minPieces, 1);
  const effectiveMaxCount = Math.max(minBuyQuantity, maxPieces, 1);
  const totalMinBase = effectiveMinCount * minSize * factor;
  const totalMaxBase = effectiveMaxCount * maxSize * factor;
  if (totalMinBase <= 0 || totalMaxBase <= 0) {
    return null;
  }

  const unitPriceMin = round2(totalPrice / totalMaxBase);
  const unitPriceMax = round2(totalPrice / totalMinBase);

  const singleSizeDisplay =
    minSize === maxSize
      ? `${formatDanishAmount(minSize)} ${displayUnit}`
      : `${formatDanishAmount(minSize)}–${formatDanishAmount(maxSize)} ${displayUnit}`;
  const piecesDisplay =
    minPieces === maxPieces ? `${minPieces}` : `${minPieces}–${maxPieces}`;
  const isMultipack = maxPieces > 1 && minBuyQuantity === 1;
  const packSizeDisplay = isMultipack
    ? `${piecesDisplay} x ${singleSizeDisplay}`
    : singleSizeDisplay;

  return {
    unitPriceMin,
    unitPriceMax,
    standardUnit,
    isRange: minSize !== maxSize || minPieces !== maxPieces,
    packSizeDisplay,
    packCount:
      effectiveMinCount === effectiveMaxCount ? effectiveMinCount : undefined,
    multipackCount:
      isMultipack && minPieces === maxPieces ? minPieces : undefined,
  };
}

function computeFromTextSize(
  combinedText: string,
  totalPrice: number,
  minBuyQuantity: number,
  skipWeightAndVolume = false,
): ParsedUnitPriceCandidate | null {
  if (!skipWeightAndVolume) {
    // Fraction kg like "PR. ½ KG" or "1/2 kg"
    const halfKgRe = new RegExp(
      `\\b(?:pr\\.?\\s*)?(½|1\\/2)\\s*kg${UNIT_TOKEN_END}`,
      "iu",
    );
    if (halfKgRe.test(combinedText)) {
      const totalKg = Math.max(minBuyQuantity, 1) * 0.5;
      const pricePerKg = round2(totalPrice / totalKg);
      return {
        unitPriceMin: pricePerKg,
        unitPriceMax: pricePerKg,
        standardUnit: "kg",
        isRange: false,
        packSizeDisplay: "0,5 kg",
        packCount: Math.max(minBuyQuantity, 1),
      };
    }
  }

  // Size range in text: "380–600 g" or "470-1080 g"
  const rangeUnitGroup = skipWeightAndVolume
    ? "(stk\\.?|pcs)"
    : "(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\\.?|pcs)";
  const rangeRe = new RegExp(
    `\\b(\\d+(?:[.,]\\d+)?)\\s*[-–]\\s*(\\d+(?:[.,]\\d+)?)\\s*${rangeUnitGroup}${UNIT_TOKEN_END}`,
    "iu",
  );
  const rangeMatch = rangeRe.exec(combinedText);
  if (rangeMatch) {
    const v1 = parseDanishNumber(rangeMatch[1] ?? "");
    const v2 = parseDanishNumber(rangeMatch[2] ?? "");
    const spec = resolveUnitSpec(rangeMatch[3]);
    if (v1 !== null && v2 !== null && spec) {
      const minSize = Math.min(v1, v2);
      const maxSize = Math.max(v1, v2);
      const effectiveCount = Math.max(minBuyQuantity, 1);
      const unitPriceMin = round2(
        totalPrice / (effectiveCount * maxSize * spec.factor),
      );
      const unitPriceMax = round2(
        totalPrice / (effectiveCount * minSize * spec.factor),
      );
      return {
        unitPriceMin,
        unitPriceMax,
        standardUnit: spec.standardUnit,
        isRange: minSize !== maxSize,
        packSizeDisplay: `${formatDanishAmount(minSize)}–${formatDanishAmount(maxSize)} ${spec.displayUnit}`,
        packCount: effectiveCount,
      };
    }
  }

  // Pack-count range notation like "3-10-pak" or "3–10-pak"
  const pakRangeRe = /\b(\d{1,3})\s*[-–]\s*(\d{1,3})\s*-\s*pak\b/i;
  const pakRangeMatch = pakRangeRe.exec(combinedText);
  if (pakRangeMatch) {
    const v1 = Number(pakRangeMatch[1]);
    const v2 = Number(pakRangeMatch[2]);
    if (Number.isInteger(v1) && Number.isInteger(v2) && v1 > 0 && v2 > 0) {
      const minCount = Math.min(v1, v2);
      const maxCount = Math.max(v1, v2);
      const effectiveCount = Math.max(minBuyQuantity, 1);
      const unitPriceMin = round2(totalPrice / (effectiveCount * maxCount));
      const unitPriceMax = round2(totalPrice / (effectiveCount * minCount));
      return {
        unitPriceMin,
        unitPriceMax,
        standardUnit: "stk",
        isRange: minCount !== maxCount,
        packSizeDisplay:
          minCount === maxCount
            ? `${minCount}-pak`
            : `${minCount}–${maxCount}-pak`,
        packCount: minCount === maxCount ? effectiveCount : undefined,
      };
    }
  }

  // Pack-count notation like "10-pak"
  const pakRe = /\b(\d{1,3})\s*-\s*pak\b/i;
  const pakMatch = pakRe.exec(combinedText);
  if (pakMatch) {
    const count = Number(pakMatch[1]);
    if (Number.isInteger(count) && count > 0) {
      const totalCount = Math.max(minBuyQuantity, 1) * count;
      const unitPrice = round2(totalPrice / totalCount);
      return {
        unitPriceMin: unitPrice,
        unitPriceMax: unitPrice,
        standardUnit: "stk",
        isRange: false,
        packSizeDisplay: `${count}-pak`,
        packCount: Math.max(minBuyQuantity, 1),
      };
    }
  }

  // Single weight/volume/count size in text: "200 g", "1,5 l", "1 liter", "10 stk.", "30 ark", "8 rl."
  // Avoid matching multi-buy counts like "3 stk. for 30 kr."
  const withoutMultiBuy = stripMultiBuyPhrases(combinedText);
  const isBagOffer =
    /\b(?:affalds|skralde|fryse|zip-?|madpakke)poser\b/i.test(combinedText);

  const measureRe = new RegExp(
    `\\b(\\d+(?:[.,]\\d+)?)\\s*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml)${UNIT_TOKEN_END}`,
    "iu",
  );
  const measureMatch = skipWeightAndVolume
    ? null
    : measureRe.exec(withoutMultiBuy);
  if (measureMatch) {
    const size = parseDanishNumber(measureMatch[1] ?? "");
    const spec = resolveUnitSpec(measureMatch[2]);
    const isBagCapacityVolume = isBagOffer && spec?.standardUnit === "l";
    if (size !== null && spec && !isBagCapacityVolume) {
      const effectiveCount = Math.max(minBuyQuantity, 1);
      const totalBase = effectiveCount * size * spec.factor;
      if (totalBase > 0) {
        const unitPrice = round2(totalPrice / totalBase);
        return {
          unitPriceMin: unitPrice,
          unitPriceMax: unitPrice,
          standardUnit: spec.standardUnit,
          isRange: false,
          packSizeDisplay: `${formatDanishAmount(size)} ${spec.displayUnit}`,
          packCount: effectiveCount,
        };
      }
    }
  }

  // Roll counts can appear multiple times in multi-variant titles/descriptions ("8 rl. toiletpapir eller 4 rl. køkkenrulle")
  const rollCounts: number[] = [];
  const rollRe = /(?<![\d.,])\b(\d{1,3})\s*(?:ruller?|rl\.?)(?=\s|$|[.,;])/gi;
  for (const m of withoutMultiBuy.matchAll(rollRe)) {
    const count = Number(m[1]);
    if (Number.isInteger(count) && count > 0) {
      rollCounts.push(count);
    }
  }
  if (rollCounts.length > 0) {
    const minCount = Math.min(...rollCounts);
    const maxCount = Math.max(...rollCounts);
    const effectiveCount = Math.max(minBuyQuantity, 1);
    const unitPriceMin = round2(totalPrice / (effectiveCount * maxCount));
    const unitPriceMax = round2(totalPrice / (effectiveCount * minCount));
    return {
      unitPriceMin,
      unitPriceMax,
      standardUnit: "stk",
      isRange: minCount !== maxCount,
      packSizeDisplay:
        minCount === maxCount
          ? `${minCount} ${minCount === 1 ? "rulle" : "ruller"}`
          : `${minCount}–${maxCount} ruller`,
      packCount: effectiveCount,
    };
  }

  // Integer-only count units ("10 stk.", "30 ark", "20 kapsler") — avoid decimal prices like "Pr. stk. 2,00 Stk."
  const countRe =
    /(?<![\d.,])\b(\d+)\s*(stk\.?|pcs|ark|kapsler|tabs)(?=\s|$|[.,;])/gi;
  for (const countMatch of withoutMultiBuy.matchAll(countRe)) {
    const prefix = withoutMultiBuy.slice(
      Math.max(0, (countMatch.index ?? 0) - 16),
      countMatch.index ?? 0,
    );
    if (/\bpr\.?\s*stk\.?\s*$/i.test(prefix)) {
      continue;
    }
    const size = Number(countMatch[1]);
    const spec = resolveUnitSpec(countMatch[2]);
    if (Number.isInteger(size) && size > 0 && spec) {
      const effectiveCount = Math.max(minBuyQuantity, 1);
      const totalBase = effectiveCount * size * spec.factor;
      if (totalBase > 0) {
        const unitPrice = round2(totalPrice / totalBase);
        const rawUnitToken = (countMatch[2] ?? "")
          .trim()
          .toLowerCase()
          .replace(/\.$/, "");
        const preservedPackUnits = new Set(["ark", "kapsler", "tabs"]);
        const displayUnit = preservedPackUnits.has(rawUnitToken)
          ? rawUnitToken
          : spec.displayUnit;
        return {
          unitPriceMin: unitPrice,
          unitPriceMax: unitPrice,
          standardUnit: spec.standardUnit,
          isRange: false,
          packSizeDisplay: `${formatDanishAmount(size)} ${displayUnit}`,
          packCount: effectiveCount,
        };
      }
    }
  }

  return null;
}

function isExplicitConsistent(
  explicit: ParsedUnitPriceCandidate,
  calculated: ParsedUnitPriceCandidate,
): boolean {
  if (explicit.standardUnit !== calculated.standardUnit) {
    return false;
  }
  if (explicit.isRange !== calculated.isRange) {
    return false;
  }
  const minDiff =
    Math.abs(explicit.unitPriceMin - calculated.unitPriceMin) /
    Math.max(calculated.unitPriceMin, 0.01);
  const maxDiff =
    Math.abs(explicit.unitPriceMax - calculated.unitPriceMax) /
    Math.max(calculated.unitPriceMax, 0.01);
  return minDiff <= 0.05 && maxDiff <= 0.05;
}

function isPerPersonMinimumBuy(
  combinedText: string,
  rawQuantity: ExternalQuantity | null,
  minBuyQuantity: number,
): boolean {
  return (
    minBuyQuantity > 1 &&
    rawQuantity?.piecesMin != null &&
    Math.round(rawQuantity.piecesMin) === minBuyQuantity &&
    /\b(?:pr\.?\s*person|kuverter|personer)\b/i.test(combinedText) &&
    !/\b\d{1,2}\s*(?:stk\.?|pk\.?|pakker?|poser?|dåser?|flasker?|bakker?)?\s+for\b/i.test(
      combinedText,
    )
  );
}

/**
 * Detects Danish promotional pack phrasing like "v/ 3 stk." (e.g. "89,- v/ 3 stk.")
 * where upstream rawQuantity reports piece count (`unitSymbol: "pcs"`, `piecesFrom > 1`)
 * and each piece also carries a weight or volume in text.
 */
function detectPerPiecePromoPackCount(
  combinedText: string,
  rawQuantity: ExternalQuantity | null,
  effectiveBuyDivisor: number,
  multipack: MultipackSpec | null,
): number {
  if (
    effectiveBuyDivisor !== 1 ||
    multipack !== null ||
    rawQuantity?.unitSymbol?.toLowerCase() !== "pcs" ||
    rawQuantity.piecesFrom == null ||
    rawQuantity.piecesFrom <= 1
  ) {
    return 1;
  }

  const perPiecePromoPackMatch =
    /\bv\/\s*(\d{1,2})\s*(?:stk\.?|pk\.?|pakker?|flasker?|dåser?)\b/i.exec(
      combinedText,
    );
  const perPiecePromoPackCount = perPiecePromoPackMatch
    ? Number(perPiecePromoPackMatch[1])
    : null;
  return perPiecePromoPackCount === Math.round(rawQuantity.piecesFrom)
    ? Math.round(rawQuantity.piecesFrom)
    : 1;
}

function computeMultipackCandidate(
  multipack: MultipackSpec | null,
  totalPrice: number,
  minBuyQuantity: number,
  combinedText: string,
): ParsedUnitPriceCandidate | null {
  if (!multipack) {
    return null;
  }

  // When upstream piecesMin (or "N for X kr") equals the "N x size" count in text
  // without explicitly specifying packs ("N pk./pakker/kasser/rammer for ..."),
  // "N x size" already describes the N multi-buy units — do not double-multiply.
  const explicitMultipackMultiBuy =
    /\b\d{1,2}\s*(?:pk\.?|pakker?|kasser?|rammer?)\s+for\b/i.test(combinedText);
  const effectiveCount =
    minBuyQuantity > 1 &&
    minBuyQuantity === multipack.countMin &&
    multipack.countMin === multipack.countMax &&
    !explicitMultipackMultiBuy
      ? 1
      : Math.max(minBuyQuantity, 1);
  const totalMinBase =
    effectiveCount * multipack.countMin * multipack.sizeMin * multipack.spec.factor;
  const totalMaxBase =
    effectiveCount * multipack.countMax * multipack.sizeMax * multipack.spec.factor;

  if (totalMinBase <= 0 || totalMaxBase <= 0) {
    return null;
  }

  return {
    unitPriceMin: round2(totalPrice / totalMaxBase),
    unitPriceMax: round2(totalPrice / totalMinBase),
    standardUnit: multipack.spec.standardUnit,
    isRange:
      multipack.sizeMin !== multipack.sizeMax ||
      multipack.countMin !== multipack.countMax,
    packSizeDisplay: multipack.display,
    packCount:
      multipack.countMin === multipack.countMax
        ? effectiveCount * multipack.countMin
        : undefined,
    multipackCount:
      multipack.countMin === multipack.countMax ? multipack.countMin : undefined,
  };
}

function computeMultiBuyOnlyCandidate(
  totalPrice: number,
  effectiveBuyDivisor: number,
): ParsedUnitPriceCandidate | null {
  if (effectiveBuyDivisor <= 1) {
    return null;
  }
  const perPiece = round2(totalPrice / effectiveBuyDivisor);
  return {
    unitPriceMin: perPiece,
    unitPriceMax: perPiece,
    standardUnit: "stk",
    isRange: false,
    packSizeDisplay: `${effectiveBuyDivisor} stk.`,
    packCount: effectiveBuyDivisor,
  };
}

function selectCalculatedCandidate(params: {
  rawQuantity: ExternalQuantity | null;
  effectiveBuyDivisor: number;
  perPiecePromoPackCount: number;
  multipack: MultipackSpec | null;
  mixedMultipackCandidate: ParsedUnitPriceCandidate | null;
  multipackCandidate: ParsedUnitPriceCandidate | null;
  drainedWeightCandidate: ParsedUnitPriceCandidate | null;
  rawCandidateWithMinBuy: ParsedUnitPriceCandidate | null;
  rawSinglePackCandidate: ParsedUnitPriceCandidate | null;
  textCandidate: ParsedUnitPriceCandidate | null;
  explicitCandidate: ParsedUnitPriceCandidate | null;
  multiBuyOnlyCandidate: ParsedUnitPriceCandidate | null;
}): {
  calculatedCandidate: ParsedUnitPriceCandidate | null;
  isPlaceholderRawStk: boolean;
} {
  const {
    rawQuantity,
    effectiveBuyDivisor,
    perPiecePromoPackCount,
    multipack,
    mixedMultipackCandidate,
    multipackCandidate,
    drainedWeightCandidate,
    rawCandidateWithMinBuy,
    rawSinglePackCandidate,
    textCandidate,
    explicitCandidate,
    multiBuyOnlyCandidate,
  } = params;

  const hasBetterTextPack =
    (rawCandidateWithMinBuy?.standardUnit === "stk" &&
      rawCandidateWithMinBuy.packSizeDisplay === "1 stk." &&
      textCandidate !== null &&
      textCandidate.packSizeDisplay !== null &&
      textCandidate.packSizeDisplay !== "1 stk.") ||
    (perPiecePromoPackCount > 1 && textCandidate !== null);

  const useRawSinglePackOverMulti =
    rawSinglePackCandidate !== null &&
    explicitCandidate !== null &&
    rawCandidateWithMinBuy !== null &&
    isExplicitConsistent(explicitCandidate, rawSinglePackCandidate) &&
    !isExplicitConsistent(explicitCandidate, rawCandidateWithMinBuy);

  const useTextOverRawRange =
    multipack === null &&
    textCandidate !== null &&
    explicitCandidate !== null &&
    rawCandidateWithMinBuy !== null &&
    rawCandidateWithMinBuy.isRange &&
    isExplicitConsistent(explicitCandidate, textCandidate) &&
    !isExplicitConsistent(explicitCandidate, rawCandidateWithMinBuy);

  const effectiveRawCandidate = useRawSinglePackOverMulti
    ? rawSinglePackCandidate
    : rawCandidateWithMinBuy;

  const preferredRawOrText =
    hasBetterTextPack || useTextOverRawRange
      ? textCandidate
      : (effectiveRawCandidate ?? textCandidate);

  const rangeCandidate = useTextOverRawRange
    ? null
    : effectiveRawCandidate?.isRange
      ? effectiveRawCandidate
      : textCandidate?.isRange
        ? textCandidate
        : null;

  const preferRangeOverSingleMultipack =
    multipackCandidate !== null &&
    !multipackCandidate.isRange &&
    rangeCandidate !== null &&
    rangeCandidate === effectiveRawCandidate &&
    rangeCandidate.standardUnit === multipackCandidate.standardUnit &&
    rawQuantity?.piecesFrom != null &&
    rawQuantity.piecesFrom > 1;

  // Primary calculation from totalPrice + pack size (mixed multipack -> multipack -> drained weight -> range -> structured/text pack -> multi-buy count)
  const calculatedCandidate =
    mixedMultipackCandidate ??
    (preferRangeOverSingleMultipack ? rangeCandidate : multipackCandidate) ??
    drainedWeightCandidate ??
    rangeCandidate ??
    preferredRawOrText ??
    multiBuyOnlyCandidate;

  const isPlaceholderRawStk =
    calculatedCandidate === rawCandidateWithMinBuy &&
    rawCandidateWithMinBuy?.standardUnit === "stk" &&
    rawCandidateWithMinBuy.packSizeDisplay === "1 stk." &&
    effectiveBuyDivisor === 1 &&
    (rawQuantity?.piecesFrom == null || rawQuantity.piecesFrom <= 1) &&
    textCandidate === null;

  return { calculatedCandidate, isPlaceholderRawStk };
}

export function normalizeUnitPrice(input: UnitPriceInput): NormalizedUnitPrice {
  return calculateUnitPrice(input).unitPrice;
}

function calculateUnitPrice(
  input: UnitPriceInput,
): { unitPrice: NormalizedUnitPrice } & Pick<
  ParsedUnitPriceCandidate,
  "packCount" | "multipackCount"
> {
  const { title, description, totalPrice, rawQuantity, isNonFood = false } = input;

  if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
    return {
      unitPrice: {
        unitPriceMin: null,
        unitPriceMax: null,
        standardUnit: null,
        minBuyQuantity: 1,
        packSizeDisplay: null,
      },
    };
  }

  const cleanedDescription = stripPurchaseLimitClauses(description);
  const combinedText = `${title}\n${cleanedDescription}`.trim();

  const rawCandidate = computeFromRawQuantity(rawQuantity, totalPrice, 1);
  const skipTextWeightAndVolume =
    isNonFood && (rawCandidate === null || rawCandidate.standardUnit === "stk");

  const multipack = skipTextWeightAndVolume
    ? null
    : detectMultipackCount(combinedText);
  const minBuyQuantity = detectMinBuyQuantity(
    combinedText,
    totalPrice,
    rawQuantity,
  );
  const effectiveBuyDivisor = isPerPersonMinimumBuy(
    combinedText,
    rawQuantity,
    minBuyQuantity,
  )
    ? 1
    : minBuyQuantity;

  const mixedMultipackCandidate = skipTextWeightAndVolume
    ? null
    : detectMixedMultipack(combinedText, totalPrice, minBuyQuantity);
  const drainedWeightCandidate = skipTextWeightAndVolume
    ? null
    : detectDrainedWeight(combinedText, totalPrice, minBuyQuantity);
  const explicitCandidate = parseExplicitUnitPrice(cleanedDescription);

  const rawCandidateWithMinBuy = computeFromRawQuantity(
    rawQuantity,
    totalPrice,
    effectiveBuyDivisor,
  );
  const rawSinglePackCandidate =
    multipack === null &&
    rawQuantity?.piecesFrom != null &&
    rawQuantity.piecesFrom > 1
      ? computeFromRawQuantity(rawQuantity, totalPrice, effectiveBuyDivisor, true)
      : null;

  const perPiecePromoPackCount = detectPerPiecePromoPackCount(
    combinedText,
    rawQuantity,
    effectiveBuyDivisor,
    multipack,
  );
  const textCandidate = computeFromTextSize(
    combinedText,
    totalPrice,
    effectiveBuyDivisor * perPiecePromoPackCount,
    skipTextWeightAndVolume,
  );
  const multipackCandidate = computeMultipackCandidate(
    multipack,
    totalPrice,
    minBuyQuantity,
    combinedText,
  );
  const multiBuyOnlyCandidate = computeMultiBuyOnlyCandidate(
    totalPrice,
    effectiveBuyDivisor,
  );

  const { calculatedCandidate, isPlaceholderRawStk } = selectCalculatedCandidate({
    rawQuantity,
    effectiveBuyDivisor,
    perPiecePromoPackCount,
    multipack,
    mixedMultipackCandidate,
    multipackCandidate,
    drainedWeightCandidate,
    rawCandidateWithMinBuy,
    rawSinglePackCandidate,
    textCandidate,
    explicitCandidate,
    multiBuyOnlyCandidate,
  });

  if (calculatedCandidate) {
    const useExplicitPrice =
      explicitCandidate &&
      (isExplicitConsistent(explicitCandidate, calculatedCandidate) ||
        (isPlaceholderRawStk &&
          explicitCandidate.standardUnit === "stk" &&
          explicitCandidate.unitPriceMin > 0 &&
          explicitCandidate.unitPriceMin < totalPrice));

    const chosenPrice = useExplicitPrice ? explicitCandidate : calculatedCandidate;
    return {
      unitPrice: {
        unitPriceMin: chosenPrice.unitPriceMin,
        unitPriceMax: chosenPrice.unitPriceMax,
        standardUnit: chosenPrice.standardUnit,
        minBuyQuantity,
        packSizeDisplay: calculatedCandidate.packSizeDisplay,
      },
      packCount: calculatedCandidate.packCount,
      multipackCount: calculatedCandidate.multipackCount,
    };
  }

  // Fallback to explicit printed Unit Price only when pack size is unknown
  if (explicitCandidate) {
    return {
      unitPrice: {
        unitPriceMin: explicitCandidate.unitPriceMin,
        unitPriceMax: explicitCandidate.unitPriceMax,
        standardUnit: explicitCandidate.standardUnit,
        minBuyQuantity,
        packSizeDisplay: null,
      },
    };
  }

  // Missing or unparseable size: graceful fallback
  return {
    unitPrice: {
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
      minBuyQuantity: 1,
      packSizeDisplay: null,
    },
  };
}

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

/** "0,5–1 l": in the packs' own unit when they share one, else the standard. */
function formatPackSizes(packs: readonly PackAmount[]): string {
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
  return `${[...new Set(amounts.map(formatDanishAmount))].join("–")} ${unit}`;
}

/** The parts of a pack size text from {@link unitPriceForPackSizes}. */
function parsePackSizes(
  display: string | null,
): { multipackPrefix: string; packs: PackAmount[] } | null {
  const match = /^(\d+ x )?([\d,]+)(?:–([\d,]+))? (\S+)$/.exec(display ?? "");
  const spec = resolveUnitSpec(match?.[4]);
  if (!match || !spec) {
    return null;
  }
  return {
    multipackPrefix: match[1] ?? "",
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
  const sizesA = parsePackSizes(a.packSizeDisplay);
  const sizesB = parsePackSizes(b.packSizeDisplay);
  return {
    unitPriceMin: Math.min(a.unitPriceMin, b.unitPriceMin),
    unitPriceMax: Math.max(
      a.unitPriceMax ?? a.unitPriceMin,
      b.unitPriceMax ?? b.unitPriceMin,
    ),
    packSizeDisplay:
      sizesA && sizesB
        ? `${sizesA.multipackPrefix}${formatPackSizes([...sizesA.packs, ...sizesB.packs])}`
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

  // "6 x 33 cl": the Offer's pack holds that many of the size.
  const multipackPrefix =
    multipackCount === undefined ? "" : `${multipackCount} x `;

  return {
    unitPriceMin: round2(input.totalPrice / (packCount * largest.base)),
    unitPriceMax: round2(input.totalPrice / (packCount * smallest.base)),
    standardUnit: offerSize.standardUnit,
    packSizeDisplay: `${multipackPrefix}${formatPackSizes(packs)}`,
  };
}
