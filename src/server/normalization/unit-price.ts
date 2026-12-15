import type { StandardUnit } from "../../shared/types.js";
import type { ExternalQuantity } from "../ingestion/circular-data-source.js";

export interface UnitPriceInput {
  title: string;
  description: string | null;
  totalPrice: number;
  rawQuantity: ExternalQuantity | null;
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
  const drainedRe =
    /\b(\d+(?:[.,]\d+)?)[ \t]*\/[ \t]*(\d+(?:[.,]\d+)?)[ \t]*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml)\b/i;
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
    `\\b(?:(\\d{1,3})[ \\t]*[x×][ \\t]*)?${numPart}(?:[ \\t]*${unitPart})?[ \\t]+(?:eller|el\\.?)[ \\t]+(?:(\\d{1,3})[ \\t]*[x×][ \\t]*)?${numPart}[ \\t]*${unitPart}\\b`,
    "i",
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
  };
}

function detectMultipackCount(text: string): {
  count: number;
  sizeMin: number;
  sizeMax: number;
  spec: UnitSpec;
  display: string;
} | null {
  const multipackRe =
    /\b(\d{1,3})\s*[x×]\s*(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?\s*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs)\b/i;
  const match = multipackRe.exec(text);
  if (!match) {
    return null;
  }

  const count = Number(match[1]);
  const sizeMin = parseDanishNumber(match[2] ?? "");
  const sizeMax = match[3] ? parseDanishNumber(match[3]) : sizeMin;
  const spec = resolveUnitSpec(match[4]);

  if (
    !Number.isInteger(count) ||
    count < 2 ||
    sizeMin === null ||
    sizeMax === null ||
    !spec
  ) {
    return null;
  }

  const minVal = Math.min(sizeMin, sizeMax);
  const maxVal = Math.max(sizeMin, sizeMax);
  const sizeText =
    minVal === maxVal
      ? `${formatDanishAmount(minVal)} ${spec.displayUnit}`
      : `${formatDanishAmount(minVal)}–${formatDanishAmount(maxVal)} ${spec.displayUnit}`;

  return {
    count,
    sizeMin: minVal,
    sizeMax: maxVal,
    spec,
    display: `${count} x ${sizeText}`,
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
      `(?<![\\d.,])(${num})(?:[-–]|[ \\t]+[-–][ \\t]+)(${num})[ \\t]*(?:kr\\.?[ \\t]*\\/[ \\t]*|pr\\.?[ \\t]*)(kg|kilo|liter|ltr|l|stk\\.?)\\b`,
      "i",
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
      `(?<![\\d.,])(${num})[ \\t]*(?:kr\\.?[ \\t]*\\/[ \\t]*|kr\\.?[ \\t]+pr\\.?[ \\t]*|pr\\.?[ \\t]*)(kg|kilo|liter|ltr|l|stk\\.?)\\b`,
      "i",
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

function computeFromRawQuantity(
  rawQuantity: ExternalQuantity | null,
  totalPrice: number,
  minBuyQuantity: number,
): ParsedUnitPriceCandidate | null {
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

  const rawPieces =
    rawQuantity.piecesFrom != null &&
    Number.isFinite(rawQuantity.piecesFrom) &&
    rawQuantity.piecesFrom > 1
      ? Math.round(rawQuantity.piecesFrom)
      : 1;
  const effectiveCount = Math.max(minBuyQuantity, rawPieces, 1);
  const totalMinBase = effectiveCount * minSize * factor;
  const totalMaxBase = effectiveCount * maxSize * factor;
  if (totalMinBase <= 0 || totalMaxBase <= 0) {
    return null;
  }

  const unitPriceMin = round2(totalPrice / totalMaxBase);
  const unitPriceMax = round2(totalPrice / totalMinBase);

  const singleSizeDisplay =
    minSize === maxSize
      ? `${formatDanishAmount(minSize)} ${displayUnit}`
      : `${formatDanishAmount(minSize)}–${formatDanishAmount(maxSize)} ${displayUnit}`;
  const packSizeDisplay =
    rawPieces > 1 && minBuyQuantity === 1
      ? `${rawPieces} x ${singleSizeDisplay}`
      : singleSizeDisplay;

  return {
    unitPriceMin,
    unitPriceMax,
    standardUnit,
    isRange: minSize !== maxSize,
    packSizeDisplay,
  };
}

function computeFromTextSize(
  combinedText: string,
  totalPrice: number,
  minBuyQuantity: number,
): ParsedUnitPriceCandidate | null {
  // Fraction kg like "PR. ½ KG" or "1/2 kg"
  const halfKgRe = /\b(?:pr\.?\s*)?(½|1\/2)\s*kg\b/i;
  if (halfKgRe.test(combinedText)) {
    const totalKg = Math.max(minBuyQuantity, 1) * 0.5;
    const pricePerKg = round2(totalPrice / totalKg);
    return {
      unitPriceMin: pricePerKg,
      unitPriceMax: pricePerKg,
      standardUnit: "kg",
      isRange: false,
      packSizeDisplay: "0,5 kg",
    };
  }

  // Size range in text: "380–600 g" or "470-1080 g"
  const rangeRe =
    /\b(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs)\b/i;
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
      };
    }
  }

  // Single weight/volume/count size in text: "200 g", "1,5 l", "1 liter", "10 stk.", "30 ark"
  // Avoid matching multi-buy counts like "3 stk. for 30 kr."
  const withoutMultiBuy = stripMultiBuyPhrases(combinedText);

  const singleRe =
    /\b(\d+(?:[.,]\d+)?)\s*(kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs|ark|ruller?|kapsler|tabs)\b/i;
  const singleMatch = singleRe.exec(withoutMultiBuy);
  if (singleMatch) {
    const size = parseDanishNumber(singleMatch[1] ?? "");
    const spec = resolveUnitSpec(singleMatch[2]);
    if (size !== null && spec) {
      const effectiveCount = Math.max(minBuyQuantity, 1);
      const totalBase = effectiveCount * size * spec.factor;
      if (totalBase > 0) {
        const unitPrice = round2(totalPrice / totalBase);
        const rawUnitToken = (singleMatch[2] ?? "")
          .trim()
          .toLowerCase()
          .replace(/\.$/, "");
        const preservedPackUnits = new Set([
          "ark",
          "ruller",
          "rulle",
          "kapsler",
          "tabs",
        ]);
        const displayUnit = preservedPackUnits.has(rawUnitToken)
          ? rawUnitToken
          : spec.displayUnit;
        return {
          unitPriceMin: unitPrice,
          unitPriceMax: unitPrice,
          standardUnit: spec.standardUnit,
          isRange: false,
          packSizeDisplay: `${formatDanishAmount(size)} ${displayUnit}`,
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

export function normalizeUnitPrice(input: UnitPriceInput): NormalizedUnitPrice {
  const { title, description, totalPrice, rawQuantity } = input;

  if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
    return {
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
      minBuyQuantity: 1,
      packSizeDisplay: null,
    };
  }

  const cleanedDescription = stripPurchaseLimitClauses(description);
  const combinedText = `${title}\n${cleanedDescription}`.trim();

  const multipack = detectMultipackCount(combinedText);
  const minBuyQuantity = detectMinBuyQuantity(
    combinedText,
    totalPrice,
    rawQuantity,
  );

  const mixedMultipackCandidate = detectMixedMultipack(
    combinedText,
    totalPrice,
    minBuyQuantity,
  );
  const drainedWeightCandidate = detectDrainedWeight(
    combinedText,
    totalPrice,
    minBuyQuantity,
  );
  const explicitCandidate = parseExplicitUnitPrice(cleanedDescription);
  const rawCandidate = computeFromRawQuantity(
    rawQuantity,
    totalPrice,
    minBuyQuantity,
  );
  const textCandidate = computeFromTextSize(
    combinedText,
    totalPrice,
    minBuyQuantity,
  );

  let multipackCandidate: ParsedUnitPriceCandidate | null = null;
  if (multipack) {
    // When upstream piecesMin (or "N for X kr") equals the "N x size" count in text
    // without explicitly specifying packs ("N pk./pakker/kasser/rammer for ..."),
    // "N x size" already describes the N multi-buy units — do not double-multiply.
    const explicitMultipackMultiBuy =
      /\b\d{1,2}\s*(?:pk\.?|pakker?|kasser?|rammer?)\s+for\b/i.test(combinedText);
    const effectiveCount =
      minBuyQuantity > 1 &&
      minBuyQuantity === multipack.count &&
      !explicitMultipackMultiBuy
        ? 1
        : Math.max(minBuyQuantity, 1);
    const totalMinBase =
      effectiveCount * multipack.count * multipack.sizeMin * multipack.spec.factor;
    const totalMaxBase =
      effectiveCount * multipack.count * multipack.sizeMax * multipack.spec.factor;
    if (totalMinBase > 0 && totalMaxBase > 0) {
      multipackCandidate = {
        unitPriceMin: round2(totalPrice / totalMaxBase),
        unitPriceMax: round2(totalPrice / totalMinBase),
        standardUnit: multipack.spec.standardUnit,
        isRange: multipack.sizeMin !== multipack.sizeMax,
        packSizeDisplay: multipack.display,
      };
    }
  }

  const hasBetterTextPack =
    rawCandidate?.standardUnit === "stk" &&
    rawCandidate.packSizeDisplay === "1 stk." &&
    textCandidate !== null &&
    textCandidate.packSizeDisplay !== null &&
    textCandidate.packSizeDisplay !== "1 stk.";

  const preferredRawOrText = hasBetterTextPack
    ? textCandidate
    : (rawCandidate ?? textCandidate);

  const rangeCandidate = rawCandidate?.isRange
    ? rawCandidate
    : textCandidate?.isRange
      ? textCandidate
      : null;

  const multiBuyOnlyCandidate: ParsedUnitPriceCandidate | null =
    minBuyQuantity > 1
      ? (() => {
          const perPiece = round2(totalPrice / minBuyQuantity);
          return {
            unitPriceMin: perPiece,
            unitPriceMax: perPiece,
            standardUnit: "stk",
            isRange: false,
            packSizeDisplay: `${minBuyQuantity} stk.`,
          };
        })()
      : null;

  // Primary calculation from totalPrice + pack size (mixed multipack -> multipack -> drained weight -> range -> structured/text pack -> multi-buy count)
  const calculatedCandidate =
    mixedMultipackCandidate ??
    multipackCandidate ??
    drainedWeightCandidate ??
    rangeCandidate ??
    preferredRawOrText ??
    multiBuyOnlyCandidate;

  if (calculatedCandidate) {
    if (
      explicitCandidate &&
      isExplicitConsistent(explicitCandidate, calculatedCandidate)
    ) {
      return {
        unitPriceMin: explicitCandidate.unitPriceMin,
        unitPriceMax: explicitCandidate.unitPriceMax,
        standardUnit: explicitCandidate.standardUnit,
        minBuyQuantity,
        packSizeDisplay: calculatedCandidate.packSizeDisplay,
      };
    }
    return {
      unitPriceMin: calculatedCandidate.unitPriceMin,
      unitPriceMax: calculatedCandidate.unitPriceMax,
      standardUnit: calculatedCandidate.standardUnit,
      minBuyQuantity,
      packSizeDisplay: calculatedCandidate.packSizeDisplay,
    };
  }

  // Fallback to explicit printed comparison price only when pack size is unknown
  if (explicitCandidate) {
    return {
      unitPriceMin: explicitCandidate.unitPriceMin,
      unitPriceMax: explicitCandidate.unitPriceMax,
      standardUnit: explicitCandidate.standardUnit,
      minBuyQuantity,
      packSizeDisplay: null,
    };
  }

  // Missing or unparseable size: graceful fallback
  return {
    unitPriceMin: null,
    unitPriceMax: null,
    standardUnit: null,
    minBuyQuantity: 1,
    packSizeDisplay: null,
  };
}
