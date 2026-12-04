import type { StandardUnit, WatchConditionType } from "../shared/types.js";

const DANISH_TIME_ZONE = "Europe/Copenhagen";

export function formatDanishPrice(price: number): string {
  const isWhole = Math.abs(price - Math.round(price)) < 0.0001;
  const formatted = price.toLocaleString("da-DK", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${formatted} kr.`;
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
